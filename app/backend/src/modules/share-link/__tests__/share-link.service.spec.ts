import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { ShareLinkService, type SharedView } from '../share-link.service';
import { SHARE_LINKS_DISABLED, SHARE_TOKEN_PREFIX } from '../share-link.constants';
import type { ShareLink } from '../share-link.entity';
import { NodeType, type Node } from '../../node/node.entity';
import type { NodeAccessService } from '../../node/node-access.service';
import type { AppSettingsService } from '../../app-settings/app-settings.service';
import type { DomainEvent, DomainEvents } from '../../../common/domain-events';
import { sha256 } from '../../../common/tokens';
import { asMock } from '../../../common/__tests__/test-utils';

const TOKEN = SHARE_TOKEN_PREFIX + 'b'.repeat(48);
const NOW = new Date('2026-11-30T10:00:00Z');
const ME = 3;

type Opts = {
  link?: object | null;
  owns?: boolean;
  setting?: string | null;
  subtree?: number[];
  nodes?: Partial<Node>[];
  ctx?: object | null;
  archivedRoot?: object | null;
  links?: object[];
  documents?: { id: number; nodeId: number; title: string; content: string }[];
};

function build(opts: Opts = {}) {
  const link =
    opts.link === undefined
      ? { id: 7, nodeId: 10, createdBy: ME, expiresAt: null, lastUsedAt: null, tokenPrefix: 'nos_bbbb' }
      : opts.link;
  const repo = {
    find: jest.fn(async () => opts.links ?? []),
    findOneBy: jest.fn(async () => link),
    delete: jest.fn(async () => ({})),
    update: jest.fn(async () => ({})),
    create: jest.fn((x: Record<string, unknown>) => x),
    save: jest.fn(async (x: Record<string, unknown>) => ({ id: 9, createdAt: NOW, ...x })),
    manager: { query: jest.fn(async (_sql: string, _params: unknown[]) => (link ? [link] : [])) },
  };
  const nodes = {
    find: jest.fn(async () => opts.nodes ?? []),
    manager: {
      query: jest.fn(async () => (opts.subtree ?? []).map((id) => ({ id }))),
      getRepository: () => ({
        find: async ({ where }: { where: { nodeId: { value: number[] } } }) =>
          (opts.documents ?? []).filter((d) => where.nodeId.value.includes(d.nodeId)),
        findOneBy: async ({ id }: { id: number }) => (opts.documents ?? []).find((d) => d.id === id) ?? null,
      }),
    },
  };
  const ctx =
    opts.ctx === undefined
      ? { node: { id: 10, type: NodeType.PROJECT, name: 'Garden', ownerId: ME }, projectId: 10, personalOwner: null }
      : opts.ctx;
  const access = {
    assertRead: jest.fn(async () => undefined),
    assertNotArchived: jest.fn(async () => undefined),
    archivedRoot: jest.fn(async () => opts.archivedRoot ?? null),
    ownsNode: jest.fn(async () => opts.owns ?? true),
    ownerContext: jest.fn(async () => ctx),
  };
  const settings = { get: jest.fn(async () => (opts.setting === undefined ? null : opts.setting)) };
  const emitted: DomainEvent[] = [];
  const events = { emit: jest.fn((e: DomainEvent) => emitted.push(e)), on: jest.fn() };
  const svc = new ShareLinkService(
    asMock<Repository<ShareLink>>(repo),
    asMock<Repository<Node>>(nodes),
    asMock<NodeAccessService>(access),
    asMock<AppSettingsService>(settings),
    asMock<DomainEvents>(events),
  );
  return { svc, repo, nodes, access, emitted };
}

const node = (id: number, parentId: number | null, over: Partial<Node> = {}): Partial<Node> => ({
  id,
  parentId,
  type: NodeType.TASK,
  title: `T${id}`,
  status: undefined,
  startHasTime: false,
  dueHasTime: false,
  isArchived: false,
  ...over,
});

describe('ShareLinkService', () => {
  describe('create', () => {
    it('returns the raw token once, stores only its hash and logs the creation', async () => {
      const { svc, repo, emitted } = build();
      const res = await svc.create(ME, 10, undefined, NOW);
      expect(res.rawToken).toMatch(/^nos_[a-f0-9]{48}$/);
      expect(repo.create.mock.calls[0][0]).toMatchObject({
        nodeId: 10,
        createdBy: ME,
        tokenHash: sha256(res.rawToken),
        expiresAt: null,
      });
      expect(JSON.stringify(res)).not.toContain(sha256(res.rawToken));
      expect(emitted).toHaveLength(1);
      expect(emitted[0]).toMatchObject({
        name: 'project.share_link_created',
        nodeId: 10,
        projectId: 10,
        owner: ME,
        actorId: ME,
        title: 'Garden',
        auditOnly: true,
        changes: { link: { prefix: res.rawToken.slice(0, 8), expiresAt: null } },
      });
    });

    it('makes no new link inside an archived subtree', async () => {
      const { svc, repo, access, emitted } = build();
      access.assertNotArchived.mockRejectedValueOnce(new ConflictException());
      await expect(svc.create(ME, 10, undefined, NOW)).rejects.toBeInstanceOf(ConflictException);
      expect(repo.save).not.toHaveBeenCalled();
      expect(emitted).toHaveLength(0);
    });

    it('a task gets a task event; a personal task names its creator as owner', async () => {
      const { svc, emitted } = build({
        ctx: { node: { id: 12, type: NodeType.TASK, title: 'Buy seeds' }, projectId: null, personalOwner: ME },
      });
      await svc.create(ME, 12, undefined, NOW);
      expect(emitted[0]).toMatchObject({ name: 'task.share_link_created', projectId: null, owner: ME });
    });

    it('someone who cannot see the node gets 404 (from the read check), before anything else', async () => {
      const { svc, access, repo } = build();
      access.assertRead.mockRejectedValueOnce(new NotFoundException());
      await expect(svc.create(ME, 10)).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('someone who can see but does not own the node gets 403', async () => {
      const { svc, repo } = build({ owns: false });
      await expect(svc.create(ME, 10)).rejects.toBeInstanceOf(ForbiddenException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('is refused while an admin has public links off', async () => {
      const { svc } = build({ setting: 'false' });
      await expect(svc.create(ME, 10)).rejects.toThrow(SHARE_LINKS_DISABLED);
    });

    it('keeps a future expiry and refuses one in the past', async () => {
      const { svc, repo } = build();
      await svc.create(ME, 10, { expiresAt: '2026-12-31T23:00:00Z' }, NOW);
      expect(repo.create.mock.calls[0][0]).toMatchObject({ expiresAt: new Date('2026-12-31T23:00:00Z') });
      await expect(svc.create(ME, 10, { expiresAt: '2026-11-30T09:59:00Z' }, NOW)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('forNode', () => {
    it('lists the links (without hashes) for the owner', async () => {
      const { svc, repo } = build();
      repo.find.mockResolvedValueOnce([
        asMock({ id: 1, nodeId: 10, createdBy: ME, tokenHash: 'HASH', tokenPrefix: 'nos_1234' }),
      ] as never);
      const res = await svc.forNode(ME, 10);
      expect(res).toMatchObject({ enabled: true, canShare: true });
      expect(res.links).toHaveLength(1);
      expect(res.links[0].active).toBe(true);
      expect(JSON.stringify(res)).not.toContain('HASH');
    });

    it('shows nothing to someone who can see the node but does not own it', async () => {
      const { svc, repo } = build({ owns: false });
      expect(await svc.forNode(ME, 10)).toEqual({ enabled: true, canShare: false, links: [] });
      expect(repo.find).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('the creator revokes, and it is logged', async () => {
      const { svc, repo, emitted } = build({ owns: false });
      await svc.remove(ME, 7);
      expect(repo.delete).toHaveBeenCalledWith(7);
      expect(emitted[0]).toMatchObject({ name: 'project.share_link_revoked', actorId: ME });
    });

    it('the current owner may revoke a link someone else created', async () => {
      const { svc, repo } = build();
      await svc.remove(99, 7);
      expect(repo.delete).toHaveBeenCalledWith(7);
    });

    it('anyone else gets 404, as for an unknown id', async () => {
      const { svc, repo } = build({ owns: false });
      await expect(svc.remove(99, 7)).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.delete).not.toHaveBeenCalled();
      const missing = build({ link: null });
      await expect(missing.svc.remove(ME, 7)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  it('a password reset deletes every link the user created, each logged as revoked', async () => {
    const links = [{ id: 7, nodeId: 10, createdBy: ME, tokenPrefix: 'nos_aaaa', expiresAt: null }];
    const { svc, repo, emitted } = build({ links });
    expect(await svc.revokeAllOf(ME)).toBe(1);
    expect(repo.find).toHaveBeenCalledWith({ where: { createdBy: ME } });
    expect(repo.delete).toHaveBeenCalledWith({ id: expect.objectContaining({ value: [7] }) });
    expect(emitted[0]).toMatchObject({ name: 'project.share_link_revoked', actorId: ME });
    const none = build();
    expect(await none.svc.revokeAllOf(ME)).toBe(0);
    expect(none.repo.delete).not.toHaveBeenCalled();
  });

  describe('archiving', () => {
    it('revokes every link on the archived node and below it, each logged as revoked', async () => {
      const links = [
        { id: 7, nodeId: 10, createdBy: ME, tokenPrefix: 'nos_aaaa', expiresAt: null },
        { id: 8, nodeId: 11, createdBy: ME, tokenPrefix: 'nos_bbbb', expiresAt: null },
      ];
      const { svc, repo, emitted } = build({ subtree: [11], links });
      expect(await svc.revokeBelow(10, ME)).toBe(2);
      expect(repo.delete).toHaveBeenCalledWith({ id: expect.objectContaining({ value: [7, 8] }) });
      expect(emitted.map((e) => [e.name, e.actorId])).toEqual([
        ['project.share_link_revoked', ME],
        ['project.share_link_revoked', ME],
      ]);
    });

    it('runs when a node is archived, not on other updates', async () => {
      const { svc } = build();
      const events = (svc as unknown as { events: { on: jest.Mock } }).events;
      const revoke = jest.spyOn(svc, 'revokeBelow').mockResolvedValue(0);
      svc.onModuleInit();
      const handler = events.on.mock.calls[0][0] as (e: object) => Promise<void>;
      await handler({ name: 'task.updated', nodeId: 5, actorId: ME, changes: { title: { from: 'a', to: 'b' } } });
      await handler({
        name: 'task.updated',
        nodeId: 5,
        actorId: ME,
        changes: { isArchived: { from: true, to: false } },
      });
      expect(revoke).not.toHaveBeenCalled();
      await handler({
        name: 'project.updated',
        nodeId: 5,
        actorId: ME,
        changes: { isArchived: { from: false, to: true } },
      });
      expect(revoke).toHaveBeenCalledWith(5, ME);
    });
  });

  describe('view', () => {
    const tree = [
      node(10, 5, { type: NodeType.PROJECT, name: 'Garden', title: undefined, ownerId: ME, createdBy: ME }),
      node(11, 10, { description: 'Dig', status: undefined, priority: 2, percentDone: 50 }),
      node(12, 11),
    ];

    it('shows the node and its live subtree with only the public fields', async () => {
      const { svc, repo } = build({ subtree: [11, 12], nodes: tree });
      const view = (await svc.view(TOKEN, NOW)) as SharedView;
      expect(view.rootId).toBe(10);
      expect(view.nodes.map((n) => n.id)).toEqual([10, 11, 12]);
      // the shared node is the root for the visitor: its real parent stays hidden
      expect(view.nodes[0]).toMatchObject({ type: 'project', title: 'Garden', parentId: null });
      expect(view.nodes[1]).toMatchObject({ title: 'T11', description: 'Dig', priority: 2, percentDone: 50 });
      const json = JSON.stringify(view);
      for (const hidden of ['ownerId', 'createdBy', 'inbox', 'bucketId', 'repeat']) expect(json).not.toContain(hidden);
      expect(repo.manager.query.mock.calls[0][1]).toEqual([sha256(TOKEN), NOW]);
      expect(repo.update).toHaveBeenCalledWith(7, { lastUsedAt: NOW });
    });

    it('an archived node is never shown, and archived nodes below it are left out with their subtree', async () => {
      expect(await build({ archivedRoot: { id: 10 }, subtree: [11, 12], nodes: tree }).svc.view(TOKEN, NOW)).toBeNull();
      // 12 (under the archived 11) comes first, as rows are not in tree order
      const withArchived = [tree[0], node(12, 11), node(11, 10, { isArchived: true }), node(13, 10)];
      const view = (await build({ subtree: [11, 12, 13], nodes: withArchived }).svc.view(TOKEN, NOW)) as SharedView;
      expect(view.nodes.map((n) => n.id).sort()).toEqual([10, 13]);
    });

    it('documents are shown only by a link that includes them, and only those of what it shows', async () => {
      const documents = [
        { id: 1, nodeId: 11, title: 'Plan', content: 'Secret plan' },
        { id: 2, nodeId: 13, title: 'Archived', content: 'x' },
        { id: 3, nodeId: 99, title: 'Elsewhere', content: 'x' },
      ];
      const nodes = [...tree, node(13, 10, { isArchived: true })];
      const link = { id: 7, nodeId: 10, createdBy: ME, expiresAt: null, lastUsedAt: null, tokenPrefix: 'nos_bbbb' };
      const without = build({ link: { ...link, includesDocuments: 0 }, subtree: [11, 12, 13], nodes, documents }).svc;
      expect((await without.view(TOKEN, NOW))?.documents).toEqual([]);
      expect(await without.viewDocument(TOKEN, 1, NOW)).toBeNull();

      const open = build({ link: { ...link, includesDocuments: 1 }, subtree: [11, 12, 13], nodes, documents }).svc;
      const view = await open.view(TOKEN, NOW);
      expect(view?.documents).toEqual([{ id: 1, nodeId: 11, title: 'Plan' }]);
      expect(await open.viewDocument(TOKEN, 1, NOW)).toEqual({ id: 1, title: 'Plan', content: 'Secret plan' });
      for (const other of [2, 3, 4]) expect(await open.viewDocument(TOKEN, other, NOW)).toBeNull();
    });

    it('a malformed token is not even looked up', async () => {
      const { svc, repo } = build();
      expect(await svc.view('nos_short', NOW)).toBeNull();
      expect(await svc.view('noc_' + 'b'.repeat(48), NOW)).toBeNull();
      expect(repo.manager.query).not.toHaveBeenCalled();
    });

    it('an unknown, expired or revoked token, or a locked creator, gives null (the query filters them)', async () => {
      const { svc } = build({ link: null });
      expect(await svc.view(TOKEN, NOW)).toBeNull();
    });

    it('stops working while public links are off', async () => {
      const { svc } = build({ setting: 'false', subtree: [], nodes: tree });
      expect(await svc.view(TOKEN, NOW)).toBeNull();
    });

    it('stops working once the creator no longer owns the node', async () => {
      const { svc } = build({ owns: false, subtree: [], nodes: tree });
      expect(await svc.view(TOKEN, NOW)).toBeNull();
    });

    it('gives null when the node itself is gone (trashed rows are hidden)', async () => {
      const { svc } = build({ subtree: [11], nodes: [tree[1]] });
      expect(await svc.view(TOKEN, NOW)).toBeNull();
    });

    it('does not write lastUsedAt more than once a minute', async () => {
      const { svc, repo } = build({
        link: { id: 7, nodeId: 10, createdBy: ME, expiresAt: null, lastUsedAt: new Date(NOW.getTime() - 30_000) },
        nodes: tree,
      });
      await svc.view(TOKEN, NOW);
      expect(repo.update).not.toHaveBeenCalled();
    });
  });
});
