import { asMock } from '../../../common/__tests__/test-utils';
import { NodeService } from '../node.service';
import type { Node } from '../node.entity';
import { NodeStatus, NodeType } from '../node.entity';

const DUE = new Date('2026-12-05T09:30:00Z');
const task = (over: Partial<Node> = {}) =>
  ({
    id: 5,
    type: NodeType.TASK,
    title: 'T',
    parentId: null,
    status: NodeStatus.OPEN,
    dueHasTime: false,
    startHasTime: false,
    ...over,
  }) as Node;

function build(existing: Node | null = null, timezone = 'Europe/Prague') {
  const qb: Record<string, jest.Mock> = {};
  for (const k of ['andWhere', 'orderBy', 'addOrderBy', 'skip', 'take', 'update', 'set', 'where'])
    qb[k] = jest.fn(() => qb);
  qb.getMany = jest.fn(async () => []);
  qb.execute = jest.fn(async () => undefined);
  const nodeRepo = {
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 99, ...x })),
    update: jest.fn(async (_id: unknown, _data: Partial<Node>) => ({})),
    findOne: jest.fn(async () => existing),
    find: jest.fn(async () => (existing ? [existing] : [])),
    createQueryBuilder: jest.fn(() => qb),
    manager: {
      query: jest.fn(async () => [{ timezone }]),
      getRepository: jest.fn(),
      createQueryBuilder: jest.fn(() => qb),
      transaction: jest.fn(async (fn: (m: object) => unknown) =>
        fn({ query: jest.fn(async () => []), getRepository: () => nodeRepo, createQueryBuilder: () => qb }),
      ),
    },
  };
  const svc = new NodeService(asMock(nodeRepo), asMock({ emit: jest.fn() }), asMock({ t: jest.fn() }));
  return { svc, nodeRepo, qb };
}

describe('NodeService time of day', () => {
  it('a new task keeps the flag it was given, and gets none without a date', async () => {
    const { svc, nodeRepo } = build();
    await svc.create({ type: NodeType.TASK, title: 'a', dueDate: DUE, dueHasTime: true });
    await svc.create({ type: NodeType.TASK, title: 'b', dueHasTime: true, startHasTime: true });
    expect(nodeRepo.create.mock.calls[0][0]).toMatchObject({ dueHasTime: true });
    expect(nodeRepo.create.mock.calls[1][0]).toMatchObject({ dueHasTime: false, startHasTime: false });
  });

  it('moving a date without a flag keeps its time of day', async () => {
    const { svc, nodeRepo } = build(task({ dueDate: DUE, dueHasTime: true }));
    await svc.update(5, { dueDate: new Date('2026-12-06T09:30:00Z') });
    expect(nodeRepo.update.mock.calls[0][1]).not.toHaveProperty('dueHasTime');
  });

  it('clearing a date drops its time; a flag needs a date', async () => {
    const timed = build(task({ dueDate: DUE, dueHasTime: true, startDate: DUE, startHasTime: true }));
    await timed.svc.update(5, { dueDate: null as unknown as Date });
    expect(timed.nodeRepo.update.mock.calls[0][1]).toMatchObject({ dueHasTime: false });
    expect(timed.nodeRepo.update.mock.calls[0][1]).not.toHaveProperty('startHasTime');

    const undated = build(task());
    await undated.svc.update(5, { startHasTime: true });
    expect(undated.nodeRepo.update.mock.calls[0][1]).toMatchObject({ startHasTime: false });
  });

  it('bulk edits clear the flag with the date and ignore a flag on its own', async () => {
    const { svc, nodeRepo } = build(task({ dueDate: DUE, dueHasTime: true }));
    await svc.updateMany([5], { dueDate: null as unknown as Date, startHasTime: true });
    expect(nodeRepo.update.mock.calls[0][1]).toEqual({ dueDate: null, dueHasTime: false });
  });

  it('overdue: a timed task after its time, a whole-day task once its day has ended in the user zone', async () => {
    const { svc, qb } = build();
    // 23:30 UTC on 4 December is already 00:30 on 5 December in Prague.
    const now = new Date('2026-12-04T23:30:00Z');
    const bounds = await svc.overdueBounds(3, now);
    expect(bounds).toEqual({ now, dayStart: new Date('2026-12-04T23:00:00Z') });
    await svc.findAll({ type: NodeType.TASK, overdue: bounds });
    const call = qb.andWhere.mock.calls.find((c) => String(c[0]).includes(':odDayStart'));
    expect(call?.[0]).toContain('node.dueHasTime = true OR node.dueDate < :odDayStart');
    expect(call?.[1]).toEqual({ odNow: now, odDayStart: bounds.dayStart });
  });
});
