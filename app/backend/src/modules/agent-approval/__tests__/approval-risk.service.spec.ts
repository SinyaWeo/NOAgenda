import { ForbiddenException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { asMock } from '../../../common/__tests__/test-utils';
import { APPROVAL_KINDS, type ApprovalKind } from '../../../common/agent-approval';
import type { AuthRequest } from '../../../common/auth-user';
import { Access, NodeAccessService } from '../../node/node-access.service';
import type { Node } from '../../node/node.entity';
import type { TeamService } from '../../team/team.service';
import type { UserService } from '../../user/user.service';
import { ApprovalRiskService, nodeVersion } from '../approval-risk.service';

type Row = Omit<Partial<Node>, 'type'> & { id: number; type: string };

/**
 * A small world: projects 1 (ann's, shared with bob) > 2 (subproject), 3 (ann's own, not shared) > 4 (shared with bob);
 * task 10 in 1, task 11 in 2, task 12 in 3, personal tasks 20 (ann's) and 21 (ann's, assigned to bob) with subtask 22; idea 30 (ann's).
 */
const ANN = 1;
const BOB = 2;
/** In no team of ann's. */
const EVE = 3;
const at = new Date('2026-12-01T10:00:00Z');
const world: Row[] = [
  { id: 1, type: 'project', name: 'Shared', parentId: null, ownerId: ANN },
  { id: 2, type: 'project', name: 'Sub', parentId: 1, ownerId: ANN },
  { id: 3, type: 'project', name: 'Own', parentId: null, ownerId: ANN },
  { id: 4, type: 'project', name: 'Opened sub', parentId: 3, ownerId: ANN },
  { id: 10, type: 'task', title: 'In shared', parentId: 1, createdBy: ANN },
  { id: 11, type: 'task', title: 'In sub', parentId: 2, createdBy: ANN },
  { id: 12, type: 'task', title: 'In own', parentId: 3, createdBy: ANN },
  { id: 20, type: 'task', title: 'Personal', parentId: null, createdBy: ANN },
  { id: 21, type: 'task', title: 'Assigned', parentId: null, createdBy: ANN },
  { id: 22, type: 'task', title: 'Below assigned', parentId: 21, createdBy: ANN },
  { id: 30, type: 'idea', description: 'An idea', parentId: null, createdBy: ANN },
  ...Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, type: 'task', title: `T${i}`, parentId: 3, createdBy: ANN })),
].map((n) => ({ updatedAt: at, ...n }));
const byId = new Map(world.map((n) => [n.id, n]));
const projectUsers = [
  { projectId: 1, userId: BOB },
  { projectId: 4, userId: BOB },
];
const assignees = [{ nodeId: 21, userId: BOB }];

const documents = [
  { id: 50, nodeId: 10, title: 'Plan', version: 3 },
  { id: 51, nodeId: 30, title: 'Sketch', version: 1 },
];

function nearestProject(id: number): number | undefined {
  for (let n = byId.get(id); n; n = n.parentId != null ? byId.get(n.parentId) : undefined) {
    if (n.type === 'project') return n.id;
  }
  return undefined;
}

/** Answers the few statements node-sql.ts and the audience count send, from `world`. */
async function query(sql: string, params: unknown[] = []): Promise<object[]> {
  const ids = params.map(Number);
  if (sql.includes('AS projectId FROM up')) {
    return ids.flatMap((id) => {
      const p = nearestProject(id);
      return p === undefined ? [] : [{ start: id, projectId: p }];
    });
  }
  if (sql.includes('SELECT start, id, ownerId FROM up')) {
    return ids.flatMap((start) => {
      const rows = [];
      for (let n = byId.get(start); n?.type === 'project'; n = n.parentId != null ? byId.get(n.parentId) : undefined) {
        rows.push({ start, id: n.id, ownerId: n.ownerId ?? null });
      }
      return rows;
    });
  }
  if (sql.includes('FROM nodes WHERE type <> ')) return world.filter((n) => ids.includes(n.parentId ?? -1));
  if (sql.includes('FROM project_users')) {
    return projectUsers.filter((r) => ids.includes(r.projectId)).map((r) => ({ userId: r.userId }));
  }
  if (sql.includes('SELECT timezone')) return [{ timezone: 'Pacific/Auckland' }];
  if (sql.includes('FROM task_assignees')) return assignees.filter((r) => ids.includes(r.nodeId));
  throw new Error(`unexpected SQL: ${sql}`);
}

function build() {
  const find = (where: Partial<Row>) =>
    world.find((n) => Object.entries(where).every(([k, v]) => (n as Record<string, unknown>)[k] === v)) ?? null;
  const nodes = {
    findOneBy: jest.fn(async (where: Partial<Row>) => find(where)),
    findBy: jest.fn(async (where: { id: { value: number[] } }) => world.filter((n) => where.id.value.includes(n.id))),
    find: jest.fn(async ({ where }: { where: { id: { value: number[] } } }) =>
      world.filter((n) => where.id.value.includes(n.id)),
    ),
    manager: {
      query: jest.fn(query),
      // Documents: 50 in task 10, 51 in idea 30.
      getRepository: () => ({
        findOne: async ({ where }: { where: { id: number; nodeId: number } }) =>
          documents.find((d) => d.id === where.id && d.nodeId === where.nodeId) ?? null,
        existsBy: async (where: { id: number; version: number }) =>
          documents.some((d) => d.id === where.id && d.version === where.version),
      }),
    },
  };
  // Who can read what is worked out by the real service, from the same world.
  const real = new NodeAccessService(
    asMock<Repository<Node>>({
      findOne: async ({ where }: { where: Partial<Row> }) => find(where),
      manager: nodes.manager,
    }),
  );
  const visible = (id: number) => byId.has(id) && byId.get(id)!.type !== 'idea';
  const seen = async (_u: number, id: number) => {
    if (!visible(id)) throw new NotFoundException();
  };
  const access = {
    assertWrite: jest.fn(seen),
    readersOf: jest.fn((id: number) => real.readersOf(id)),
    readersAt: jest.fn((parentId: number | null, moving: Node[]) => real.readersAt(parentId, moving)),
    assertCanModify: jest.fn(async (u: number, n: Row) => seen(u, n.id)),
    assertCanRemove: jest.fn(async () => undefined),
    assertCanReparent: jest.fn(async (u: number, _ids: number[], parentId: number | null) =>
      parentId === null ? undefined : seen(u, parentId),
    ),
    assertCanUseAsParent: jest.fn(async () => undefined),
    level: jest.fn(async (user: number, id: number) => {
      if (user === ANN) return Access.ADMIN;
      let top = byId.get(id)!;
      while (top.parentId != null) top = byId.get(top.parentId)!;
      const sees = assignees.some((a) => a.nodeId === top.id && a.userId === user);
      return sees ? Access.WRITE : Access.NONE;
    }),
    assertProject: jest.fn(async (_u: number, id: number) => {
      if (byId.get(id)?.type !== 'project') throw new NotFoundException();
    }),
  };
  const teams = { isSelfOrManagedTeamMember: jest.fn(async (_u: number, person: number) => person === BOB) };
  const users = {
    assertActive: jest.fn(async () => undefined),
    findByIdSafe: jest.fn(async (id: number) => ({ id, username: 'bob', name: 'Bob', avatarUrl: null })),
  };
  const svc = new ApprovalRiskService(
    asMock<Repository<Node>>(nodes),
    asMock<NodeAccessService>(access),
    asMock<TeamService>(teams),
    asMock<UserService>(users),
  );
  return { svc, access };
}

const request = (method: string, path: string, params: Record<string, string>, body?: unknown) =>
  asMock<AuthRequest>({ method, route: { path }, params, body, user: { userId: ANN } });
const assess = (req: AuthRequest, kinds: readonly ApprovalKind[] = APPROVAL_KINDS) => build().svc.assess(kinds, req);

describe('ApprovalRiskService', () => {
  it('deleting is always risky, and says what goes along', async () => {
    const risk = await assess(request('DELETE', '/projects/:id', { id: '1' }));
    expect(risk).toMatchObject({
      kind: 'delete',
      summary: { item: { id: 1, type: 'project', title: 'Shared' }, below: 3 },
      versions: {
        nodes: { '1': expect.stringMatching(/^[0-9a-f]{64}$/) },
        tree: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    });
    expect(await assess(request('DELETE', '/ideas/:id', { id: '30' }))).toMatchObject({ kind: 'delete' });
  });

  it('deleting a document says which one of what, and holds only while nobody changed it', async () => {
    const { svc } = build();
    const inTask = request('DELETE', '/nodes/:nodeId/documents/:id', { nodeId: '10', id: '50' });
    const risk = await svc.assess(APPROVAL_KINDS, inTask);
    expect(risk).toMatchObject({
      kind: 'delete',
      summary: { item: { id: 10, title: 'In shared' }, document: 'Plan' },
      versions: { documents: { '50': 3 } },
    });
    expect(await svc.stillSo(ANN, risk!.versions)).toBe(true);
    expect(await svc.stillSo(ANN, { nodes: {}, documents: { '50': 2 } })).toBe(false);
    const inIdea = request('DELETE', '/ideas/:ideaId/documents/:id', { ideaId: '30', id: '51' });
    expect(await svc.assess(APPROVAL_KINDS, inIdea)).toMatchObject({ summary: { document: 'Sketch' } });
    const elsewhere = request('DELETE', '/nodes/:nodeId/documents/:id', { nodeId: '10', id: '51' });
    await expect(svc.assess(APPROVAL_KINDS, elsewhere)).rejects.toThrow(NotFoundException);
  });

  it('answers 404 like the route for what the token cannot see, so ids cannot be probed', async () => {
    await expect(assess(request('DELETE', '/tasks/:id', { id: '999' }))).rejects.toThrow(NotFoundException);
    await expect(assess(request('POST', '/comments', {}, { taskId: 999, content: 'x' }))).rejects.toThrow(
      NotFoundException,
    );
  });

  it('runs the route’s own checks first, so what the token may not do is refused (403) and never proposed', async () => {
    const { svc, access } = build();
    access.assertCanRemove.mockRejectedValueOnce(new ForbiddenException());
    await expect(svc.assess(APPROVAL_KINDS, request('DELETE', '/projects/:id', { id: '1' }))).rejects.toThrow(
      ForbiddenException,
    );
    access.assertWrite.mockRejectedValueOnce(new ForbiddenException());
    await expect(
      svc.assess(APPROVAL_KINDS, request('POST', '/comments', {}, { taskId: 11, content: 'x' })),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      svc.assess(APPROVAL_KINDS, request('PATCH', '/nodes/:id/move', { id: '10' }, { parentId: 999 })),
    ).rejects.toThrow(NotFoundException);
  });

  it('a kind the token does not ask for is not risky', async () => {
    expect(await assess(request('DELETE', '/tasks/:id', { id: '10' }), ['move'])).toBeNull();
  });

  it('moving within one project tree is not risky; out of it, into another or into a project is', async () => {
    expect(await assess(request('PATCH', '/nodes/:id/move', { id: '11' }, { parentId: 1 }))).toBeNull();
    expect(await assess(request('PUT', '/tasks/:id', { id: '11' }, { title: 'only a title' }))).toBeNull();
    expect(await assess(request('PUT', '/tasks/:id', { id: '10' }, { parentId: 3 }))).toMatchObject({
      kind: 'move',
      summary: { from: { id: 1, name: 'Shared' }, to: { id: 3, name: 'Own' }, audience: 0 },
    });
    expect(await assess(request('PUT', '/tasks/:id', { id: '20' }, { projectId: 1 }))).toMatchObject({
      kind: 'move',
      summary: { from: null, to: { id: 1, name: 'Shared' }, audience: 1 },
    });
    expect(await assess(request('PATCH', '/nodes/:id/move', { id: '12' }, {}))).toMatchObject({
      summary: { from: { id: 3 }, to: null },
    });
    // Between personal tasks: still personal.
    expect(await assess(request('PATCH', '/nodes/:id/move', { id: '22' }, { parentId: 20 }))).toBeNull();
  });

  it('a move that stays in its place is risky when it opens the item to someone', async () => {
    // Personal, under a personal task bob is assigned to.
    const under = await assess(request('PATCH', '/nodes/:id/move', { id: '20' }, { parentId: 21 }));
    expect(under).toMatchObject({
      kind: 'move',
      summary: { from: null, to: { id: 21, name: 'Assigned' }, audience: 1 },
      versions: { readers: { parentId: 21, ids: [BOB] } },
    });
    expect(await assess(request('PUT', '/tasks/:id', { id: '20' }, { parentId: 21 }))).toMatchObject({ kind: 'move' });
    // The same in bulk, however few.
    expect(await assess(request('POST', '/tasks/bulk', {}, { ids: [20], data: { parentId: 21 } }))).toMatchObject({
      kind: 'move',
      summary: { to: { id: 21 }, audience: 1 },
    });
    // Within one project tree, into a subproject shared with bob; back out of it nobody is added.
    expect(await assess(request('PATCH', '/nodes/:id/move', { id: '12' }, { parentId: 4 }))).toMatchObject({
      kind: 'move',
      summary: { from: { id: 3 }, to: { id: 4, name: 'Opened sub' }, audience: 1 },
    });
    // Bob reads both sides already.
    expect(await assess(request('PATCH', '/nodes/:id/move', { id: '10' }, { parentId: 2 }))).toBeNull();
    // Only when the token asks about moves.
    expect(
      await assess(request('PATCH', '/nodes/:id/move', { id: '20' }, { parentId: 21 }), ['delete', 'share']),
    ).toBeNull();
  });

  it('assigning is risky only when it opens a personal task to someone', async () => {
    const assign = (taskId: number, userId: number) =>
      request('POST', '/tasks/:taskId/assignees', { taskId: String(taskId) }, { userId });
    expect(await assess(assign(20, BOB))).toMatchObject({
      kind: 'share',
      summary: { item: { id: 20 }, below: 0, person: { id: BOB, username: 'bob', name: 'Bob' } },
      versions: { nodes: { '20': expect.any(String) }, tree: expect.any(String) },
    });
    // Bob sees it already; ann herself does too.
    expect(await assess(assign(21, BOB))).toBeNull();
    expect(await assess(assign(20, ANN))).toBeNull();
    // What the route refuses (in a project, not in ann's teams, no such value) is left to it.
    expect(await assess(assign(12, BOB))).toBeNull();
    expect(await assess(assign(20, EVE))).toBeNull();
    expect(await assess(request('POST', '/tasks/:taskId/assignees', { taskId: '20' }, { userId: 'x' }))).toBeNull();
    await expect(assess(assign(999, BOB))).rejects.toThrow(NotFoundException);
    expect(await assess(assign(20, BOB), ['move'])).toBeNull();
  });

  it('a subproject taken to the top leaves its project; a top-level project moved to the top stays', async () => {
    expect(await assess(request('PUT', '/projects/:id', { id: '2' }, { parentId: null }))).toMatchObject({
      summary: { from: { id: 1 }, to: { id: 2, name: 'Sub' } },
    });
    expect(await assess(request('PUT', '/projects/:id', { id: '3' }, { parentId: null }))).toBeNull();
  });

  it('attaching an idea to a project, or turning an attached idea into a task there, is a move', async () => {
    expect(await assess(request('PUT', '/ideas/:id', { id: '30' }, { projectId: 1 }))).toMatchObject({
      kind: 'move',
      summary: { to: { id: 1 }, audience: 1 },
    });
    expect(await assess(request('PUT', '/ideas/:id', { id: '30' }, { text: 'new' }))).toBeNull();
    expect(await assess(request('POST', '/ideas/:id/convert', { id: '30' }, { to: 'task' }))).toBeNull();
  });

  it('a comment is risky only where someone else can read it', async () => {
    expect(await assess(request('POST', '/comments', {}, { taskId: 12, content: 'private' }))).toBeNull();
    expect(await assess(request('POST', '/comments', {}, { taskId: 20, content: 'private' }))).toBeNull();
    expect(await assess(request('POST', '/comments', {}, { taskId: 11, content: 'read by bob' }))).toMatchObject({
      kind: 'comment',
      summary: { item: { id: 11 }, text: 'read by bob', audience: 1 },
    });
    // A personal task assigned to someone else, through its top-level task.
    expect(await assess(request('POST', '/comments', {}, { taskId: 22, content: 'x' }))).toMatchObject({
      summary: { audience: 1 },
    });
  });

  it('a bulk change of more than ten tasks is risky, of ten is not', async () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => 100 + i);
    expect(await assess(request('POST', '/tasks/bulk', {}, { ids: ids(10), data: { priority: 2 } }))).toBeNull();
    expect(await assess(request('POST', '/tasks/bulk', {}, { ids: ids(11), data: { priority: 2 } }))).toMatchObject({
      kind: 'bulk',
      summary: { count: 11, fields: { priority: 2 } },
    });
    // A few tasks moved out of their project are a move.
    expect(await assess(request('POST', '/tasks/bulk', {}, { ids: [100], data: { parentId: 1 } }))).toMatchObject({
      kind: 'move',
      summary: { to: { id: 1 }, audience: 1 },
    });
    const changes = ids(11).map((id) => ({ id, startDate: null, dueDate: '2026-12-23T23:00:00.000Z' })); // noon there
    expect(await assess(request('POST', '/tasks/schedule', {}, { changes }))).toMatchObject({
      kind: 'bulk',
      summary: {
        count: 11,
        dates: expect.arrayContaining([expect.objectContaining({ id: 100, to: { start: null, due: '2026-12-24' } })]),
      },
    });
  });

  it('leaves malformed input to the route, which refuses it', async () => {
    expect(await assess(request('POST', '/tasks/bulk', {}, { ids: 'all', data: {} }))).toBeNull();
    expect(await assess(request('PATCH', '/nodes/:id/move', { id: '10' }, { parentId: 'x' }))).toBeNull();
    expect(await assess(request('POST', '/comments', {}, { taskId: 11 }))).toBeNull();
  });

  it('fails loudly for a marked route it has no rule for', async () => {
    await expect(assess(request('DELETE', '/labels/:id', { id: '1' }))).rejects.toThrow(InternalServerErrorException);
  });
});

describe('ApprovalRiskService.stillSo', () => {
  /** Put a row in for the time of `check`. */
  async function during<T>(list: T[], row: T, check: () => Promise<void>) {
    list.push(row);
    const n = row as unknown as Row;
    if (n.type) byId.set(n.id, n);
    try {
      await check();
    } finally {
      list.pop();
      if (n.type) byId.delete(n.id);
    }
  }
  const basisOf = async (req: AuthRequest) => (await assess(req))!.versions;
  const holds = (basis: Parameters<ApprovalRiskService['stillSo']>[1]) => build().svc.stillSo(ANN, basis);

  it('holds while nothing changed', async () => {
    for (const req of [
      request('DELETE', '/projects/:id', { id: '1' }),
      request('PUT', '/tasks/:id', { id: '20' }, { projectId: 1 }),
      request('PATCH', '/nodes/:id/move', { id: '10' }, {}),
      request('POST', '/comments', {}, { taskId: 11, content: 'x' }),
      request('POST', '/tasks/:taskId/assignees', { taskId: '20' }, { userId: BOB }),
      request('PUT', '/ideas/:id', { id: '30' }, { projectId: 1 }),
      request('POST', '/tasks/bulk', {}, { ids: [100, 101], data: { parentId: 1 } }),
    ]) {
      expect(await holds(await basisOf(req))).toBe(true);
    }
  });

  it('a deletion no longer holds once something was put below it, at any depth', async () => {
    const basis = await basisOf(request('DELETE', '/projects/:id', { id: '1' }));
    const added = { id: 50, type: 'task', title: 'Important', parentId: 2, createdBy: ANN, updatedAt: at };
    await during(world, added, async () => expect(await holds(basis)).toBe(false));
    expect(await holds(basis)).toBe(true);
  });

  it('a move, comment or assignment does not once more would be opened, or to someone new', async () => {
    const move = await basisOf(request('PUT', '/tasks/:id', { id: '20' }, { projectId: 3 }));
    const comment = await basisOf(request('POST', '/comments', {}, { taskId: 11, content: 'x' }));
    await during(projectUsers, { projectId: 3, userId: EVE }, async () => {
      expect(await holds(move)).toBe(false);
      expect(await holds(comment)).toBe(true); // another project
    });
    await during(projectUsers, { projectId: 1, userId: EVE }, async () => expect(await holds(comment)).toBe(false));
    const share = await basisOf(request('POST', '/tasks/:taskId/assignees', { taskId: '20' }, { userId: BOB }));
    const below = { id: 51, type: 'task', title: 'Private', parentId: 20, createdBy: ANN, updatedAt: at };
    await during(world, below, async () => {
      expect(await holds(share)).toBe(false);
      expect(await holds(move)).toBe(false);
    });
  });

  it('someone who can no longer read it does not matter', async () => {
    const basis = await basisOf(request('PUT', '/tasks/:id', { id: '20' }, { projectId: 1 }));
    expect(await holds({ ...basis, readers: { parentId: 1, ids: [BOB, EVE] } })).toBe(true);
  });

  it('nor does one whose target is gone, or that was stored before any of this was checked', async () => {
    const basis = await basisOf(request('PUT', '/tasks/:id', { id: '20' }, { parentId: 21 }));
    expect(await holds({ ...basis, readers: { parentId: 999, ids: [BOB] } })).toBe(false);
    expect(await holds({ '20': 'abc' } as never)).toBe(false);
    expect(await holds(null)).toBe(false);
  });
});

describe('nodeVersion', () => {
  const n = (over: Partial<Node>) =>
    asMock<Node>({ id: 1, type: 'task', title: 'A', updatedAt: at, deletedAt: null, ...over });
  it('changes with any field of its own, even within the same second, and with going to the trash', () => {
    expect(nodeVersion(n({}))).toBe(nodeVersion(n({ updatedAt: new Date('2027-01-01') })));
    expect(nodeVersion(n({ title: 'B' }))).not.toBe(nodeVersion(n({})));
    expect(nodeVersion(n({ parentId: 4 }))).not.toBe(nodeVersion(n({})));
    expect(nodeVersion(n({ deletedAt: new Date() }))).not.toBe(nodeVersion(n({})));
  });
});
