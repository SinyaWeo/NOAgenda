import { BadRequestException } from '@nestjs/common';
import { NodeService, SUBPROJECT_AFTER_PARENT } from '../node.service';
import type { Node } from '../node.entity';
import { NodeStatus, NodeType, RepeatMode } from '../node.entity';
import { asMock, listsNothing, locksGranted } from '../../../common/__tests__/test-utils';

type Row = Pick<Node, 'id' | 'type' | 'parentId' | 'dueDate' | 'dueHasTime' | 'status'> & Partial<Node>;

/** A tiny in-memory `nodes` table that answers the raw SQL the deadline checks run. */
function build(rows: Row[]) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ids = (params: unknown[] | undefined) => (params ?? []).map(Number);
  const query = jest.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes('SELECT timezone FROM users')) return [{ timezone: 'UTC' }];
    if (sql.includes('SELECT start, id, dueDate, dueHasTime FROM up')) {
      const out: object[] = [];
      for (const start of ids(params)) {
        for (let cur = byId.get(start); cur && cur.type === NodeType.PROJECT; cur = byId.get(cur.parentId ?? -1)) {
          if (cur.dueDate) out.push({ start, id: cur.id, dueDate: cur.dueDate, dueHasTime: cur.dueHasTime ? 1 : 0 });
        }
      }
      return out;
    }
    if (sql.includes('SELECT start, id AS projectId FROM up')) {
      const out: object[] = [];
      for (const start of ids(params)) {
        let cur = byId.get(start);
        while (cur && cur.type !== NodeType.PROJECT) cur = byId.get(cur.parentId ?? -1);
        if (cur) out.push({ start, projectId: cur.id });
      }
      return out;
    }
    if (sql.includes('SELECT id FROM nodes WHERE type <> ')) {
      const parents = new Set(ids(params));
      return rows.filter((r) => r.parentId != null && parents.has(r.parentId)).map((r) => ({ id: r.id }));
    }
    if (sql.includes('SELECT id, type, dueDate, dueHasTime FROM nodes')) {
      return ids(params)
        .map((id) => byId.get(id))
        .filter((r): r is Row => !!r?.dueDate)
        .filter((r) => r.type === NodeType.PROJECT || r.status !== NodeStatus.DONE)
        .map((r) => ({ id: r.id, type: r.type, dueDate: r.dueDate, dueHasTime: r.dueHasTime ? 1 : 0 }));
    }
    return [];
  });
  const chain = () => {
    const q: Record<string, jest.Mock> = {};
    for (const k of ['update', 'set', 'where', 'andWhere']) q[k] = jest.fn(() => q);
    q.execute = jest.fn(async () => ({}));
    return q;
  };
  const repo = {
    ...listsNothing(),
    create: jest.fn((x: object) => x),
    save: jest.fn(async (x: object) => ({ id: 99, ...x })),
    update: jest.fn(async () => ({})),
    findOne: jest.fn(async ({ where }: { where: { id: number } }) => byId.get(where.id) ?? null),
    find: jest.fn(async () => rows),
    manager: {
      query,
      createQueryBuilder: jest.fn(chain),
      getRepository: () => ({ insert: jest.fn(), find: jest.fn(async () => []), delete: jest.fn() }),
      transaction: jest.fn(async (_level: string, fn: (m: object) => unknown) =>
        fn({ query: locksGranted(query), getRepository: () => repo, createQueryBuilder: chain }),
      ),
    },
  };
  const svc = new NodeService(asMock(repo), asMock({ emit: jest.fn() }), asMock({ t: (_l: string, k: string) => k }));
  return { svc, repo };
}

const noon = (d: string) => new Date(`${d}T12:00:00Z`);
const project = (id: number, parentId: number | null, due: string | null): Row => ({
  id,
  type: NodeType.PROJECT,
  parentId,
  dueDate: due ? noon(due) : undefined,
  dueHasTime: false,
  status: undefined,
});
const task = (id: number, parentId: number, due: string, status: NodeStatus = NodeStatus.OPEN): Row => ({
  id,
  type: NodeType.TASK,
  parentId,
  dueDate: noon(due),
  dueHasTime: false,
  status,
});

describe('NodeService project deadlines', () => {
  it('refuses a deadline earlier than an open task inside (also one in a subproject), with the counts', async () => {
    const { svc, repo } = build([
      project(1, null, '2030-01-20'),
      task(2, 1, '2030-01-15'),
      project(3, 1, null),
      task(4, 3, '2030-01-18'),
    ]);
    await expect(svc.update(1, { dueDate: noon('2030-01-14') }, 7)).rejects.toThrow(
      'Due after the project deadline: 2 tasks, 0 subprojects',
    );
    expect(repo.update).not.toHaveBeenCalled();
    await svc.update(1, { dueDate: noon('2030-01-18') }, 7); // the deadline day itself is still in
    expect(repo.update).toHaveBeenCalled();
  });

  it('done tasks do not hold a deadline back', async () => {
    const { svc, repo } = build([project(1, null, '2030-01-20'), task(2, 1, '2030-01-15', NodeStatus.DONE)]);
    await svc.update(1, { dueDate: noon('2030-01-10') }, 7);
    expect(repo.update).toHaveBeenCalledWith(1, expect.objectContaining({ dueDate: noon('2030-01-10') }));
  });

  it('counts subprojects due after the new deadline', async () => {
    const { svc } = build([project(1, null, null), project(3, 1, '2030-01-18')]);
    await expect(svc.update(1, { dueDate: noon('2030-01-12') }, 7)).rejects.toThrow(
      'Due after the project deadline: 0 tasks, 1 subprojects',
    );
  });

  it('a subproject cannot be due after a project above it (create and update)', async () => {
    const { svc, repo } = build([project(1, null, '2030-01-10'), project(3, 1, null)]);
    await expect(
      svc.create({ type: NodeType.PROJECT, name: 'Sub', parentId: 1, dueDate: noon('2030-01-11') }, 7),
    ).rejects.toThrow(SUBPROJECT_AFTER_PARENT);
    await expect(svc.update(3, { dueDate: noon('2030-01-11') }, 7)).rejects.toThrow(SUBPROJECT_AFTER_PARENT);
    expect(repo.save).not.toHaveBeenCalled();
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('moving a project under one with an earlier deadline is refused when its contents would overflow', async () => {
    const { svc, repo } = build([project(1, null, '2030-01-10'), project(5, null, null), task(6, 5, '2030-01-15')]);
    await expect(svc.move(5, 1, 7)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update(5, { parentId: 1 }, 7)).rejects.toThrow('Due after the project deadline: 1 tasks');
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('an unrelated edit of an overflowing project is not refused', async () => {
    const { svc, repo } = build([project(1, null, '2030-01-10'), task(2, 1, '2030-01-15')]);
    await svc.update(1, { name: 'Renamed' }, 7);
    expect(repo.update).toHaveBeenCalledWith(1, { name: 'Renamed' });
  });

  it('a task due after the deadline is saved (the UI only warns)', async () => {
    const { svc, repo } = build([project(1, null, '2030-01-10'), task(2, 1, '2030-01-05')]);
    await svc.update(2, { dueDate: noon('2030-01-15') }, 7);
    expect(repo.update).toHaveBeenCalledWith(2, expect.objectContaining({ dueDate: noon('2030-01-15') }));
  });

  it('deadlinesOf: the strictest due date of the project and the ones above it', async () => {
    const { svc } = build([project(1, null, '2030-01-10'), project(3, 1, '2030-01-08'), task(4, 3, '2030-01-01')]);
    const map = await svc.deadlinesOf([4], 'UTC');
    expect(map.get(4)).toEqual({ date: noon('2030-01-08'), hasTime: false, projectId: 3 });
  });

  describe('repeating tasks', () => {
    const daily = (due: string): Row => ({
      ...task(2, 1, due),
      repeatAfter: 1,
      repeatMode: RepeatMode.DEFAULT,
    });

    it('completing the last cycle before the deadline ends the series', async () => {
      const { svc, repo } = build([project(1, null, '2030-01-10'), daily('2030-01-10')]);
      jest.useFakeTimers({ now: noon('2030-01-10') });
      try {
        await svc.update(2, { status: NodeStatus.DONE }, 7);
      } finally {
        jest.useRealTimers();
      }
      expect(repo.update).toHaveBeenCalledWith(2, { status: NodeStatus.DONE });
    });

    it('before the deadline the series goes on', async () => {
      const { svc, repo } = build([project(1, null, '2030-01-10'), daily('2030-01-08')]);
      jest.useFakeTimers({ now: noon('2030-01-08') });
      try {
        await svc.update(2, { status: NodeStatus.DONE }, 7);
      } finally {
        jest.useRealTimers();
      }
      expect(repo.update).toHaveBeenCalledWith(
        2,
        expect.objectContaining({ status: NodeStatus.OPEN, dueDate: noon('2030-01-09') }),
      );
    });
  });
});
