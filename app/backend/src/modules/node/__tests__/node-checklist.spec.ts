import { BadRequestException } from '@nestjs/common';
import { In } from 'typeorm';
import { asMock, listsNothing } from '../../../common/__tests__/test-utils';
import { NodeService } from '../node.service';
import type { Node } from '../node.entity';
import { NodeStatus, NodeType, RepeatMode } from '../node.entity';
import { ChecklistItem, MAX_CHECKLIST_ITEMS } from '../../checklist-item/checklist-item.entity';
import { itemsToText, linesToItems } from '../node-checklist';

const task = (over: Partial<Node> = {}) =>
  ({ id: 5, type: NodeType.TASK, title: 'Evening', parentId: null, createdBy: 3, ...over }) as Node;

const repeating = (over: Partial<Node> = {}) =>
  task({
    status: NodeStatus.OPEN,
    dueDate: new Date('2030-01-10T19:00:00Z'),
    repeatMode: RepeatMode.DEFAULT,
    repeatAfter: 1,
    isChecklist: true,
    ...over,
  });

/** Node and checklist-item repositories; `counts` is what the grouped item count returns. */
function build(
  stored: Node[],
  opts: { titles?: string[]; counts?: { nodeId: number; done: number; total: number }[] } = {},
) {
  const byId = new Map(stored.map((n) => [n.id, n]));
  const qb: Record<string, jest.Mock> = {};
  for (const k of ['select', 'addSelect', 'where', 'groupBy', 'update', 'set', 'andWhere']) qb[k] = jest.fn(() => qb);
  qb.getRawMany = jest.fn(async () =>
    (opts.counts ?? []).map((c) => ({ ...c, done: String(c.done), total: String(c.total) })),
  );
  qb.execute = jest.fn(async () => undefined);
  const items = {
    /** Asked for ticked items, it has item 31 of task 5. */
    find: jest.fn(async (o?: { where?: { done?: boolean } }) =>
      o?.where?.done ? [{ id: 31, nodeId: 5 }] : (opts.titles ?? []).map((title, i) => ({ id: i + 1, title })),
    ),
    delete: jest.fn(async () => ({})),
    insert: jest.fn(async () => ({})),
    update: jest.fn(async () => ({})),
    createQueryBuilder: jest.fn(() => qb),
  };
  const query = jest.fn(async (_sql: string, _params?: unknown[]) => [] as unknown[]);
  const repo = {
    ...listsNothing(),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 99, ...x })),
    update: jest.fn(async () => ({})),
    findOne: jest.fn(async ({ where }: { where: { id: number } }) => byId.get(where.id) ?? null),
    find: jest.fn(async () => stored),
    manager: {} as Record<string, unknown>,
  };
  const manager: Record<string, unknown> = {
    query,
    createQueryBuilder: jest.fn(() => qb),
    getRepository: (entity: unknown) => (entity === ChecklistItem ? items : repo),
    transaction: jest.fn(async (_level: string, fn: (m: object) => unknown): Promise<unknown> => fn(manager)),
  };
  repo.manager = manager;
  const svc = new NodeService(asMock(repo), asMock({ emit: jest.fn() }), asMock({ t: (_l: string, k: string) => k }));
  const completions = () =>
    query.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO task_completions')).map(([, p]) => p);
  return { svc, repo, items, manager, completions };
}

describe('linesToItems / itemsToText', () => {
  it('turns each non-empty line into an item, without list markers', () => {
    expect(linesToItems('Water\n\n- Read\n* [x] Walk\n1. Sleep\r\n  ')).toEqual(['Water', 'Read', 'Walk', 'Sleep']);
    expect(linesToItems(null)).toEqual([]);
  });
  it(`keeps at most ${MAX_CHECKLIST_ITEMS} items`, () => {
    expect(linesToItems(Array.from({ length: 250 }, (_, i) => `i${i}`).join('\n'))).toHaveLength(MAX_CHECKLIST_ITEMS);
  });
  it('puts the items after any description that is left', () => {
    expect(itemsToText('', ['a', 'b'])).toBe('a\nb');
    expect(itemsToText('Note', ['a'])).toBe('Note\n\na');
    expect(itemsToText('Note', [])).toBe('Note');
  });
});

describe('NodeService checklist mode', () => {
  it('text → checklist: description lines become items and the description is cleared, in one transaction', async () => {
    const { svc, repo, items, manager } = build([task({ description: 'Water\nRead' })]);
    await svc.update(5, { isChecklist: true });
    expect(manager.transaction).toHaveBeenCalledTimes(1);
    expect(repo.update).toHaveBeenCalledWith(5, { isChecklist: true, description: '' });
    expect(items.insert).toHaveBeenCalledWith([
      { nodeId: 5, title: 'Water', position: 1, done: false },
      { nodeId: 5, title: 'Read', position: 2, done: false },
    ]);
  });

  it('checklist → text: items become description lines and are deleted', async () => {
    const { svc, repo, items } = build([task({ isChecklist: true, description: '' })], { titles: ['Water', 'Read'] });
    await svc.update(5, { isChecklist: false });
    expect(repo.update).toHaveBeenCalledWith(5, { isChecklist: false, description: 'Water\nRead' });
    expect(items.delete).toHaveBeenCalledWith({ nodeId: 5 });
    expect(items.insert).not.toHaveBeenCalled();
  });

  it('saving the mode it already has changes nothing about the items', async () => {
    const { svc, repo, items, manager } = build([task({ isChecklist: true })]);
    await svc.update(5, { isChecklist: true, title: 'Renamed' });
    expect(manager.transaction).not.toHaveBeenCalled();
    expect(repo.update).toHaveBeenCalledWith(5, { title: 'Renamed' });
    expect(items.delete).not.toHaveBeenCalled();
  });

  it('only tasks can be checklists', async () => {
    const { svc, repo } = build([task({ type: NodeType.PROJECT })]);
    await expect(svc.update(5, { isChecklist: true })).rejects.toThrow(BadRequestException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('bulk edits cannot switch modes', async () => {
    const { svc } = build([task()]);
    await expect(svc.updateMany([5], { isChecklist: true })).rejects.toThrow(BadRequestException);
  });

  describe('a repeating checklist task', () => {
    it('records the items ticked in the cycle, then unticks them', async () => {
      const { svc, items, completions } = build([repeating()], { counts: [{ nodeId: 5, done: 3, total: 5 }] });
      await svc.update(5, { status: NodeStatus.DONE }, 9);
      expect(completions()).toHaveLength(1);
      expect(completions()[0]?.slice(-2)).toEqual([3, 5]);
      expect(items.update).toHaveBeenCalledWith({ id: In([31]) }, { done: false, doneAt: null });
    });

    it('keeps the items ticked when the task opts out of the reset', async () => {
      const { svc, items, completions } = build([repeating({ repeatResetSubtasks: false })], {
        counts: [{ nodeId: 5, done: 2, total: 2 }],
      });
      await svc.update(5, { status: NodeStatus.DONE });
      expect(completions()[0]?.slice(-2)).toEqual([2, 2]);
      expect(items.update).not.toHaveBeenCalled();
    });

    it('a checklist without items records 0/0, a text task records no counts', async () => {
      const empty = build([repeating()]);
      await empty.svc.update(5, { status: NodeStatus.DONE });
      expect(empty.completions()[0]?.slice(-2)).toEqual([0, 0]);
      const text = build([repeating({ isChecklist: false })]);
      await text.svc.update(5, { status: NodeStatus.DONE });
      expect(text.completions()[0]?.slice(-2)).toEqual([null, null]);
      expect(text.items.update).not.toHaveBeenCalled();
    });

    it('the bulk path counts before it unticks', async () => {
      const { svc, items, completions } = build([repeating()], { counts: [{ nodeId: 5, done: 1, total: 4 }] });
      const order: string[] = [];
      items.createQueryBuilder.mockImplementationOnce(() => {
        order.push('count');
        const qb: Record<string, jest.Mock> = {};
        for (const k of ['select', 'addSelect', 'where', 'groupBy']) qb[k] = jest.fn(() => qb);
        qb.getRawMany = jest.fn(async () => [{ nodeId: 5, done: '1', total: '4' }]);
        return qb;
      });
      items.update.mockImplementation(async () => {
        order.push('untick');
        return {};
      });
      await svc.updateMany([5], { status: NodeStatus.DONE });
      expect(order).toEqual(['count', 'untick']);
      expect(completions()[0]?.slice(-2)).toEqual([1, 4]);
    });
  });
});
