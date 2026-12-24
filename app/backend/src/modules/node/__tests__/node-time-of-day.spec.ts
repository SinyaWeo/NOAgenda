import { asMock, listsNothing, locksGranted } from '../../../common/__tests__/test-utils';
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
  for (const k of [
    'select',
    'addSelect',
    'andWhere',
    'orderBy',
    'addOrderBy',
    'skip',
    'take',
    'update',
    'set',
    'where',
  ])
    qb[k] = jest.fn(() => qb);
  qb.getRawAndEntities = jest.fn(async () => ({ entities: [], raw: [] }));
  qb.execute = jest.fn(async () => undefined);
  const nodeRepo = {
    ...listsNothing(),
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
      transaction: jest.fn(async (_level: string, fn: (m: object) => unknown) =>
        fn({ query: locksGranted(), getRepository: () => nodeRepo, createQueryBuilder: () => qb }),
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

  it('a date without a time is saved as its day, whatever instant was sent for it', async () => {
    const day = new Date('2026-12-05T12:00:00Z');
    const auckland = build(task({ dueDate: new Date('2026-12-01T12:00:00Z') }), 'Pacific/Auckland');
    // Local noon there is 23:00 the day before in UTC.
    await auckland.svc.update(5, { dueDate: new Date('2026-12-04T23:00:00Z') }, 3);
    await auckland.svc.update(
      5,
      { dueDate: '2026-12-05' as unknown as Date, repeatUntil: new Date('2026-12-04T23:00:00Z') },
      3,
    );
    await auckland.svc.updateMany([5], { dueDate: new Date('2026-12-04T23:00:00Z') }, 3);
    expect(auckland.nodeRepo.update.mock.calls.map((c) => c[1].dueDate)).toEqual([day, day, day]);
    expect(auckland.nodeRepo.update.mock.calls[1][1].repeatUntil).toEqual(day);
    await auckland.svc
      .create({ type: NodeType.PROJECT, startDate: new Date('2026-12-04T23:00:00Z') }, 3)
      .catch(() => 0);
    expect(auckland.nodeRepo.create.mock.calls[0][0].startDate).toEqual(day);
  });

  it('a flag changed on its own turns a day into its noon there, and a time into its day', async () => {
    const whole = build(task({ dueDate: new Date('2026-12-05T12:00:00Z') }), 'Pacific/Auckland');
    await whole.svc.update(5, { dueHasTime: true }, 3);
    expect(whole.nodeRepo.update.mock.calls[0][1]).toEqual({
      dueHasTime: true,
      dueDate: new Date('2026-12-04T23:00:00Z'),
    });
    const timed = build(task({ dueDate: new Date('2026-12-04T20:00:00Z'), dueHasTime: true }), 'Pacific/Auckland');
    await timed.svc.update(5, { dueHasTime: false }, 3);
    expect(timed.nodeRepo.update.mock.calls[0][1]).toEqual({
      dueHasTime: false,
      dueDate: new Date('2026-12-05T12:00:00Z'),
    });
  });

  it('a search by due date takes whole days by the user calendar and timed ones by the instant', async () => {
    const { svc, qb } = build(null, 'Pacific/Auckland');
    const [dueAfter, dueBefore] = [new Date('2026-12-04T11:00:00Z'), new Date('2026-12-05T10:59:59.999Z')]; // the 5th there
    await svc.findAll({ type: NodeType.TASK, userId: 3, dueAfter, dueBefore });
    const params = Object.assign({}, ...qb.andWhere.mock.calls.map((c) => c[1]));
    expect(params).toMatchObject({
      dueAfter,
      dueBefore,
      dueAfterDay: new Date('2026-12-05T00:00:00Z'),
      dueBeforeDay: new Date('2026-12-05T23:59:59.999Z'),
    });
  });

  it('bulk edits clear the flag with the date and ignore a flag on its own', async () => {
    const { svc, nodeRepo } = build(task({ dueDate: DUE, dueHasTime: true }));
    await svc.updateMany([5], { dueDate: null as unknown as Date, startHasTime: true });
    expect(nodeRepo.update.mock.calls[0][1]).toEqual({ dueDate: null, dueHasTime: false });
  });

  it('overdue: a timed task after its time, a whole-day task once its day is before today in the user zone', async () => {
    const { svc, qb } = build();
    // 23:30 UTC on 4 December is already 00:30 on 5 December in Prague.
    const now = new Date('2026-12-04T23:30:00Z');
    const bounds = await svc.overdueBounds(3, now);
    expect(bounds).toEqual({ now, today: new Date('2026-12-05T12:00:00Z') });
    await svc.findAll({ userId: 3, type: NodeType.TASK, overdue: bounds });
    const call = qb.andWhere.mock.calls.find((c) => String(c[0]).includes(':odToday'));
    expect(call?.[0]).toBe('node.dueDate < IF(node.dueHasTime, :odNow, :odToday)');
    expect(call?.[1]).toEqual({ odNow: now, odToday: bounds.today });
  });
});
