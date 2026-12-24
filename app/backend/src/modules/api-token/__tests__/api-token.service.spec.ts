import { NotFoundException } from '@nestjs/common';
import { ApiTokenService, API_TOKEN_PREFIX, TOKEN_EMPTY, TOKEN_NOT_LIMITED } from '../api-token.service';
import { sha256 } from '../../../common/tokens';
import type { Repository } from 'typeorm';
import type { ApiToken } from '../api-token.entity';
import type { ApiTokenProject } from '../api-token-project.entity';
import { Access, type NodeAccessService } from '../../node/node-access.service';
import type { NodeService } from '../../node/node.service';
import { asMock } from '../../../common/__tests__/test-utils';

function build() {
  const repo = {
    find: jest.fn(async (_options?: unknown): Promise<unknown[]> => []),
    findOne: jest.fn(),
    delete: jest.fn(async () => ({})),
    update: jest.fn(async () => ({})),
    save: jest.fn(async (x: Record<string, unknown>) => ({ id: 5, createdAt: new Date(0), ...x })),
    insert: jest.fn(async () => ({})),
    manager: {
      query: jest.fn(),
      // The transaction's repositories and the one for project names are all this same fake.
      getRepository: jest.fn(),
      transaction: jest.fn(),
    },
  };
  repo.manager.getRepository.mockReturnValue(repo);
  repo.manager.transaction.mockImplementation((fn: (m: unknown) => unknown) => fn(repo.manager));
  const projects = { find: jest.fn(async (): Promise<unknown[]> => []) };
  const access = {
    assertProject: jest.fn(async () => undefined),
    levels: jest.fn(async (_user: number, ids: number[]) => new Map(ids.map((id) => [id, Access.READ]))),
  };
  const svc = new ApiTokenService(
    asMock<Repository<ApiToken>>(repo),
    asMock<Repository<ApiTokenProject>>(projects),
    asMock<NodeService>({}),
    asMock<NodeAccessService>(access),
  );
  return { svc, repo, projects, access };
}

describe('ApiTokenService', () => {
  it('findAll scopes to the user and never returns the hash', async () => {
    const { svc, repo } = build();
    repo.find.mockResolvedValue([{ id: 1, userId: 3, name: 'n', token: 'HASH' }]);
    const res = await svc.findAll(3);
    expect(repo.find).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 3 } }));
    expect(res).toMatchObject([{ id: 1, name: 'n' }]);
    expect(JSON.stringify(res)).not.toContain('HASH');
  });

  describe('create', () => {
    it('returns the raw token once and stores only its hash', async () => {
      const { svc, repo } = build();
      const res = await svc.create(3, 'ci', { scope: 'write' }, new Date(1000));
      expect(res.rawToken.startsWith(API_TOKEN_PREFIX)).toBe(true);
      const stored = repo.save.mock.calls[0][0];
      expect(stored.token).toBe(sha256(res.rawToken));
      expect(stored.token).not.toBe(res.rawToken);
      expect(stored.tokenPrefix).toBe(res.rawToken.slice(0, 8));
      expect(stored).toMatchObject({ userId: 3, name: 'ci', scope: 'write', expiresAt: new Date(1000) });
      expect((res as { token?: string }).token).toBeUndefined();
    });

    const limited = { limited: true, projects: [{ projectId: 10, scope: 'add' as const, comment: true }] };

    it('limits a token to the chosen projects, after checking the user can see each', async () => {
      const { svc, repo, access } = build();
      await svc.create(3, 'bot', { ...limited, ideas: 'read' });
      expect(access.assertProject).toHaveBeenCalledWith(3, 10, Access.READ);
      expect(repo.save.mock.calls[0][0]).toMatchObject({ limited: true, scope: 'read', ideasScope: 'read' });
      expect(repo.insert).toHaveBeenCalledWith([{ apiTokenId: 5, projectId: 10, scope: 'add', comment: true }]);
      access.assertProject.mockRejectedValueOnce(new NotFoundException());
      await expect(svc.create(3, 'bot', limited)).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.save).toHaveBeenCalledTimes(1);
    });

    it('never takes a list without `limited`, or `limited` without a list', async () => {
      const { svc, repo } = build();
      await expect(svc.create(3, 'x', { ...limited, limited: undefined })).rejects.toThrow(TOKEN_NOT_LIMITED);
      await expect(svc.create(3, 'x', { scope: 'write', ideas: 'read' })).rejects.toThrow(TOKEN_NOT_LIMITED);
      await expect(svc.create(3, 'x', { limited: true, projects: [] })).rejects.toThrow(TOKEN_EMPTY);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('defaults to read scope and generates unique tokens', async () => {
      const { svc, repo } = build();
      const a = await svc.create(1, 'a');
      const b = await svc.create(1, 'b');
      expect(repo.save.mock.calls[0][0].scope).toBe('read');
      expect(a.rawToken).not.toBe(b.rawToken);
    });
  });

  describe('setAccess', () => {
    it("replaces the access of the user's own token, keeping projects it already had", async () => {
      const { svc, repo, projects, access } = build();
      repo.findOne.mockResolvedValue({ id: 4, limited: true });
      projects.find.mockResolvedValue([{ apiTokenId: 4, projectId: 10, scope: 'read', comment: false }]);
      await svc.setAccess(4, 3, {
        limited: true,
        projects: [
          { projectId: 10, scope: 'write' },
          { projectId: 11, scope: 'read' },
        ],
      });
      expect(access.assertProject.mock.calls).toEqual([[3, 11, Access.READ]]);
      expect(repo.delete).toHaveBeenCalledWith({ apiTokenId: 4 });
      expect(repo.insert).toHaveBeenCalledTimes(1);
      repo.findOne.mockResolvedValue(null);
      await expect(svc.setAccess(4, 9, { scope: 'delete' })).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('remove', () => {
    it('deletes only a token owned by the user', async () => {
      const { svc, repo } = build();
      repo.findOne.mockResolvedValue({ id: 4 });
      await svc.remove(4, 3);
      expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 4, userId: 3 } });
      expect(repo.delete).toHaveBeenCalledWith(4);
      // What it still asked approval for can never be carried out now.
      expect(repo.update).toHaveBeenCalledWith(
        { apiTokenId: 4, status: 'pending' },
        { status: 'rejected', decidedAt: expect.any(Date) },
      );
    });
    it("404s (and does not delete) for someone else's token", async () => {
      const { svc, repo } = build();
      repo.findOne.mockResolvedValue(null);
      await expect(svc.remove(4, 9)).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.delete).not.toHaveBeenCalled();
    });
  });

  describe('authenticate', () => {
    const row = {
      id: 2,
      username: 'ann',
      role: 'user',
      tokenId: 8,
      tokenName: 'OpenClaw',
      scope: 'write',
      limited: 0,
      personalScope: null,
      personalComment: 0,
      ideasScope: null,
      lastUsedAt: null,
    };

    it('rejects tokens without the prefix without querying', async () => {
      const { svc, repo } = build();
      expect(await svc.authenticate('eyJjwt')).toBeNull();
      expect(repo.manager.query).not.toHaveBeenCalled();
    });

    it('looks up by hash, not raw value, with an expiry date param', async () => {
      const { svc, repo } = build();
      repo.manager.query.mockResolvedValue([]);
      expect(await svc.authenticate('noa_abc')).toBeNull();
      const [sql, params] = repo.manager.query.mock.calls[0];
      expect(sql).toContain('expiresAt');
      expect(params[0]).toBe(sha256('noa_abc'));
      expect(params[1]).toBeInstanceOf(Date);
    });

    it('returns the user and records first use', async () => {
      const { svc, repo } = build();
      repo.manager.query.mockResolvedValue([{ ...row }]);
      expect(await svc.authenticate('noa_abc')).toEqual({
        id: 2,
        username: 'ann',
        role: 'user',
        tokenId: 8,
        tokenName: 'OpenClaw',
        scope: 'write',
        mfaMissing: false,
        changes: { limit: 100, pausedAt: null },
        approvals: ['delete', 'move', 'comment', 'bulk', 'share'],
      });
      expect(repo.update).toHaveBeenCalledWith(8, { lastUsedAt: expect.any(Date) });
    });

    it('reads what waits for approval (MariaDB gives JSON as text; null = all of it)', async () => {
      const { svc, repo } = build();
      repo.manager.query.mockResolvedValue([{ ...row, approvalKinds: '["comment","delete"]' }]);
      expect((await svc.authenticate('noa_abc'))?.approvals).toEqual(['delete', 'comment']);
      repo.manager.query.mockResolvedValue([{ ...row, approvalKinds: '[]' }]);
      expect((await svc.authenticate('noa_abc'))?.approvals).toEqual([]);
    });

    it('finds a token by id for an approved proposal, with the same checks', async () => {
      const { svc, repo } = build();
      repo.manager.query.mockResolvedValue([{ ...row }]);
      expect(await svc.authenticateById(8)).toMatchObject({ tokenId: 8, username: 'ann' });
      const [sql, params] = repo.manager.query.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('t.id = ?');
      expect(sql).toContain('u.isLocked = 0');
      expect(params[0]).toBe(8);
      repo.manager.query.mockResolvedValue([]);
      expect(await svc.authenticateById(9)).toBeNull();
    });

    it('reads its own change limit and pause', async () => {
      const { svc, repo } = build();
      const paused = new Date('2026-12-01T10:00:00Z');
      repo.manager.query.mockResolvedValue([{ ...row, changeLimit: 0, pausedAt: paused }]);
      expect((await svc.authenticate('noa_abc'))?.changes).toEqual({ limit: 0, pausedAt: paused });
    });

    it('gives a limited token its list and no scope, also when the list is empty', async () => {
      const { svc, repo, projects } = build();
      repo.manager.query.mockResolvedValue([{ ...row, scope: 'delete', limited: 1, personalScope: 'add' }]);
      projects.find.mockResolvedValue([{ projectId: 10, scope: 'bogus', comment: true }]);
      expect(await svc.authenticate('noa_abc')).toMatchObject({
        scope: 'read',
        limit: {
          projects: new Map([[10, { scope: 'read', comment: true }]]),
          personal: { scope: 'add', comment: false },
          ideas: null,
        },
      });
      projects.find.mockResolvedValue([]);
      repo.manager.query.mockResolvedValue([{ ...row, limited: 1 }]);
      expect((await svc.authenticate('noa_abc'))?.limit).toEqual({ projects: new Map(), personal: null, ideas: null });
    });

    it('says when the user must set up 2FA first (MySQL answers 1/0, or "1" as text)', async () => {
      const { svc, repo } = build();
      repo.manager.query.mockResolvedValue([{ ...row, mfaMissing: '1' }]);
      expect(await svc.authenticate('noa_abc')).toMatchObject({ mfaMissing: true });
    });

    it('throttles lastUsedAt updates to once a minute', async () => {
      const { svc, repo } = build();
      repo.manager.query.mockResolvedValue([{ ...row, lastUsedAt: new Date(Date.now() - 5_000) }]);
      await svc.authenticate('noa_abc');
      expect(repo.update).not.toHaveBeenCalled();
      repo.manager.query.mockResolvedValue([{ ...row, lastUsedAt: new Date(Date.now() - 120_000) }]);
      await svc.authenticate('noa_abc');
      expect(repo.update).toHaveBeenCalledTimes(1);
    });

    it('treats any unknown scope value as read (least privilege)', async () => {
      const { svc, repo } = build();
      repo.manager.query.mockResolvedValue([{ ...row, scope: 'admin', lastUsedAt: new Date() }]);
      expect((await svc.authenticate('noa_abc'))?.scope).toBe('read');
    });
  });
});
