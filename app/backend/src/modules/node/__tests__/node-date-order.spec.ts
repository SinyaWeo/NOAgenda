import { asMock, listsNothing } from '../../../common/__tests__/test-utils';
import { startsAfterDue } from '../../../common/whole-day';
import { NodeService, START_AFTER_DUE } from '../node.service';
import type { Node } from '../node.entity';
import { NodeType } from '../node.entity';

const d = (s: string) => new Date(s);
const day = d('2027-05-10T12:00:00Z'); // a whole day
const afternoon = d('2027-05-10T13:00:00Z'); // 15:00 in Prague
const later = d('2027-05-15T12:00:00Z');

function build(stored: Partial<Node>[]) {
  const nodes = stored.map((n, i) => ({ id: i + 1, type: NodeType.TASK, title: 'T', ...n }) as Node);
  const query = jest.fn(async (sql: string) => (sql.includes('FROM users') ? [{ timezone: 'Europe/Prague' }] : []));
  const repo = {
    ...listsNothing(),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 99, ...x })),
    update: jest.fn(async () => ({})),
    findOne: jest.fn(async ({ where }: { where: { id: number } }) => nodes.find((n) => n.id === where.id) ?? null),
    find: jest.fn(async () => nodes),
    manager: {} as object,
  };
  repo.manager = {
    query,
    transaction: async (_level: string, fn: (m: object) => unknown) => fn({ query, getRepository: () => repo }),
  };
  return { svc: new NodeService(asMock(repo), asMock({ emit: jest.fn() }), asMock({ t: (k: string) => k })), repo };
}

describe('startsAfterDue', () => {
  const at = (date: Date, hasTime = false) => ({ date, hasTime });
  it('goes by day, and by time only when both have one', () => {
    expect(startsAfterDue(at(afternoon, true), at(day), 'Europe/Prague')).toBe(false);
    expect(startsAfterDue(at(day), at(d('2027-05-10T06:00:00Z'), true), 'Europe/Prague')).toBe(false);
    expect(startsAfterDue(at(afternoon, true), at(d('2027-05-10T06:00:00Z'), true), 'Europe/Prague')).toBe(true);
    expect(startsAfterDue(at(later), at(day), 'Europe/Prague')).toBe(true);
  });
});

describe('a task cannot start after it is due', () => {
  it('on create, update, bulk edit and reschedule', async () => {
    const { svc, repo } = build([{ startDate: day, dueDate: later }]);
    await expect(svc.create({ type: NodeType.TASK, startDate: later, dueDate: day }, 3)).rejects.toThrow(
      START_AFTER_DUE,
    );
    await expect(svc.update(1, { dueDate: d('2027-05-01T10:00:00Z') }, 3)).rejects.toThrow(START_AFTER_DUE);
    await expect(svc.updateMany([1], { dueDate: d('2027-05-01T10:00:00Z') }, 3)).rejects.toThrow(START_AFTER_DUE);
    await expect(svc.reschedule([{ id: 1, startDate: later, dueDate: day }], 3)).rejects.toThrow(START_AFTER_DUE);
    expect(repo.save).not.toHaveBeenCalled();
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('an afternoon start on a whole-day due date can be moved', async () => {
    const { svc, repo } = build([{ startDate: afternoon, startHasTime: true, dueDate: day }]);
    await svc.reschedule([{ id: 1, startDate: d('2027-05-11T12:00:00Z'), dueDate: d('2027-05-11T10:00:00Z') }], 3);
    expect(repo.update).toHaveBeenCalledTimes(1);
  });

  it('an older task that breaks the rule can still be edited, and copied as it is', async () => {
    const { svc, repo } = build([{ startDate: later, dueDate: day }]);
    await svc.update(1, { title: 'New', startDate: later, dueDate: day }, 3);
    await svc.create({ type: NodeType.TASK, startDate: later, dueDate: day }, 3, async () => undefined);
    expect(repo.update).toHaveBeenCalledTimes(1);
    expect(repo.save).toHaveBeenCalledTimes(1);
  });

  it('a project is not held to it here (its form checks)', async () => {
    const { svc } = build([]);
    const project = { type: NodeType.PROJECT, startDate: later, dueDate: day };
    await expect(svc.create(project, 3)).rejects.not.toThrow(START_AFTER_DUE);
  });
});
