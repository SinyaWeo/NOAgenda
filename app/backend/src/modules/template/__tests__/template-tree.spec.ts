import { BadRequestException } from '@nestjs/common';
import type { Node } from '../../node/node.entity';
import { NodeStatus, NodeType, RepeatMode } from '../../node/node.entity';
import { RelationKind } from '../../task-relation/task-relation.entity';
import { buildTree, countTasks, hasDates, mapTexts, parseDay, plan, walk, type SnapshotInput } from '../template-tree';
import { BUILTIN_TEMPLATES } from '../template.builtins';
import { MAX_TEMPLATE_NODES } from '../template.types';

const n = (over: Partial<Node> & { children?: Node[] }): Node => ({ isArchived: false, children: [], ...over }) as Node;

const input = (root: Node, over: Partial<SnapshotInput> = {}): SnapshotInput => ({
  root,
  labels: new Map(),
  reminders: new Map(),
  checklists: new Map(),
  relations: [],
  buckets: new Map(),
  timeZone: 'Europe/Prague',
  ...over,
});

describe('buildTree', () => {
  const project = n({
    id: 1,
    type: NodeType.PROJECT,
    name: 'Launch',
    description: 'All of it',
    children: [
      n({
        id: 2,
        type: NodeType.TASK,
        title: 'Design',
        status: NodeStatus.DONE,
        percentDone: 100,
        bucketId: 11,
        // 2026-03-10 09:30 Prague (winter time, UTC+1)
        startDate: new Date('2026-03-10T08:30:00Z'),
        startHasTime: true,
        dueDate: new Date('2026-03-12T16:00:00Z'),
        dueHasTime: true,
        children: [n({ id: 3, type: NodeType.TASK, title: 'Sketch', bucketId: 12 })],
      }),
      n({
        id: 4,
        type: NodeType.TASK,
        title: 'Ship',
        // 2026-04-01 17:00 Prague (summer time, UTC+2)
        dueDate: new Date('2026-04-01T15:00:00Z'),
        dueHasTime: true,
        repeatMode: RepeatMode.WEEKLY,
        repeatAfter: 1,
        repeatWeekdays: '1,5',
        repeatUntil: new Date('2026-05-01T12:00:00Z'),
        repeatResetSubtasks: false,
      }),
      n({ id: 5, type: NodeType.TASK, title: 'Old', isArchived: true }),
      n({ id: 6, type: NodeType.IDEA, title: 'Private idea' }),
    ],
  });
  const buckets = new Map([
    [
      1,
      [
        { id: 11, title: 'Backlog', status: NodeStatus.OPEN, limit: null },
        { id: 12, title: 'Doing', status: NodeStatus.IN_PROGRESS, limit: 3 },
        { id: 13, title: 'Done', status: NodeStatus.DONE, limit: null },
      ],
    ],
  ]);

  it('keeps the structure, texts and columns, and drops status, archived nodes and ideas', () => {
    const tree = buildTree(input(project, { buckets }));
    expect(tree.kind).toBe('project');
    expect(tree.root.title).toBe('Launch');
    expect(tree.root.buckets).toEqual([
      { title: 'Backlog', status: NodeStatus.OPEN, limit: null },
      { title: 'Doing', status: NodeStatus.IN_PROGRESS, limit: 3 },
      { title: 'Done', status: NodeStatus.DONE, limit: null },
    ]);
    expect(walk(tree).map((w) => w.node.title)).toEqual(['Launch', 'Design', 'Sketch', 'Ship']);
    const design = tree.root.children[0];
    expect(design).not.toHaveProperty('status');
    // An open column is kept, an in-progress one is not (everything starts open).
    expect(design.bucket).toBe(0);
    expect(design.children[0].bucket).toBeUndefined();
  });

  it('stores dates as days after the earliest one, at the wall-clock time', () => {
    const tree = buildTree(input(project, { buckets }));
    const [design, ship] = [tree.root.children[0], tree.root.children[1]];
    expect(design.start).toEqual({ day: 0, time: '09:30' });
    expect(design.due).toEqual({ day: 2, time: '17:00' });
    expect(ship.due).toEqual({ day: 22, time: '17:00' });
    expect(ship.repeatUntil).toEqual({ day: 52, time: '12:00' });
    expect(ship).toMatchObject({ repeatMode: RepeatMode.WEEKLY, repeatAfter: 1, repeatWeekdays: '1,5' });
    expect(ship.repeatResetSubtasks).toBe(false);
  });

  it('keeps labels, relative reminders and only relations inside the subtree', () => {
    const tree = buildTree(
      input(project, {
        labels: new Map([[2, [{ title: 'ux', color: '#f00' }]]]),
        reminders: new Map([[4, [{ daysBefore: 1, atTime: '08:00' }]]]),
        relations: [
          { nodeId: 2, relatedId: 4, kind: RelationKind.BLOCKS },
          { nodeId: 2, relatedId: 4, kind: RelationKind.BLOCKS },
          { nodeId: 2, relatedId: 99, kind: RelationKind.RELATED },
        ],
      }),
    );
    expect(tree.root.children[0].labels).toEqual([{ title: 'ux', color: '#f00' }]);
    expect(tree.root.children[1].reminders).toEqual([{ daysBefore: 1, atTime: '08:00' }]);
    expect(tree.relations).toEqual([{ from: 1, to: 3, kind: RelationKind.BLOCKS }]);
  });

  it('a task template has no dates when its tasks have none', () => {
    const tree = buildTree(input(n({ id: 7, type: NodeType.TASK, title: 'Alone' })));
    expect(tree.kind).toBe('task');
    expect(hasDates(tree)).toBe(false);
    expect(countTasks(tree)).toBe(1);
  });

  it('refuses a subtree that is too large', () => {
    const many = Array.from({ length: MAX_TEMPLATE_NODES + 1 }, (_, i) =>
      n({ id: 100 + i, type: NodeType.TASK, title: `t${i}` }),
    );
    expect(() => buildTree(input(n({ id: 1, type: NodeType.PROJECT, name: 'P', children: many })))).toThrow(
      BadRequestException,
    );
  });
});

describe('plan', () => {
  it('moves every date to the chosen start day, keeping wall-clock times across DST', () => {
    const tree = buildTree(
      input(
        n({
          id: 1,
          type: NodeType.TASK,
          title: 'Root',
          dueDate: new Date('2026-03-10T12:00:00Z'), // a whole day
          children: [
            n({
              id: 2,
              type: NodeType.TASK,
              title: 'Later',
              dueDate: new Date('2026-03-12T16:00:00Z'),
              dueHasTime: true,
            }),
          ],
        }),
      ),
    );
    // Start on 2026-03-28: the second date (+2 days) is after the switch to summer time.
    const planned = plan(tree, { year: 2026, month: 3, day: 28 }, 'Europe/Prague');
    expect(planned[0].dueDate?.toISOString()).toBe('2026-03-28T12:00:00.000Z');
    expect(planned[1].dueDate?.toISOString()).toBe('2026-03-30T15:00:00.000Z');
    expect(planned[1].parent).toBe(0);
  });

  it('remembers which dates have a time of day', () => {
    const tree = buildTree(
      input(
        n({
          id: 1,
          type: NodeType.PROJECT,
          name: 'P',
          children: [
            n({
              id: 2,
              type: NodeType.TASK,
              title: 'Timed',
              dueDate: new Date('2026-03-12T16:00:00Z'),
              dueHasTime: true,
              startDate: new Date('2026-03-10T12:00:00Z'),
              startHasTime: false,
            }),
            n({ id: 3, type: NodeType.TASK, title: 'No date', dueHasTime: true }),
          ],
        }),
      ),
    );
    const [timed, undated] = tree.root.children;
    expect(timed.dueTimed).toBe(true);
    expect(timed.startTimed).toBeUndefined();
    expect(undated.dueTimed).toBeUndefined();
  });

  it('parseDay rejects invalid days', () => {
    expect(parseDay('2026-02-28')).toEqual({ year: 2026, month: 2, day: 28 });
    expect(() => parseDay('2026-02-30')).toThrow(BadRequestException);
    expect(() => parseDay('tomorrow')).toThrow(BadRequestException);
  });
});

describe('checklists', () => {
  const task = n({ id: 1, type: NodeType.TASK, title: 'Evening', isChecklist: true });
  it('snapshots a checklist task with its items, as format version 2', () => {
    const tree = buildTree(input(task, { checklists: new Map([[1, ['Water', 'Read']]]) }));
    expect(tree.version).toBe(2);
    expect(tree.root).toMatchObject({ isChecklist: true, checklist: ['Water', 'Read'] });
  });
  it('leaves text tasks without a checklist, and translates item titles with the rest', () => {
    expect(buildTree(input(n({ id: 2, type: NodeType.TASK, title: 'Plain' }))).root.checklist).toBeUndefined();
    const tree = buildTree(input(task, { checklists: new Map([[1, ['Water']]]) }));
    expect(mapTexts(tree, (t) => t.toUpperCase()).root.checklist).toEqual(['WATER']);
  });
});

describe('built-in templates', () => {
  it.each(BUILTIN_TEMPLATES.map((b) => [b.key, b]))('%s is well formed', (_key, b) => {
    const nodes = walk(b.tree);
    expect(nodes[0].node.type).toBe(b.tree.kind);
    for (const r of b.tree.relations) {
      expect(nodes[r.from]?.node.type).toBe('task');
      expect(nodes[r.to]?.node.type).toBe('task');
    }
    const texts: string[] = [];
    mapTexts(b.tree, (t) => {
      texts.push(t);
      return t;
    });
    for (const t of texts) expect(t).toMatch(/^template\./);
  });
});

describe('a monthly task on the 31st', () => {
  const monthly = (dueDate: string, repeatAnchor: string | null) =>
    buildTree(
      input(
        n({
          id: 7,
          type: NodeType.TASK,
          title: 'Rent',
          dueDate: new Date(dueDate),
          repeatMode: RepeatMode.MONTHLY,
          repeatAfter: 1,
          repeatAnchor,
        }),
      ),
    );

  it('is remembered while it is due on the last day of a shorter month', () => {
    const tree = monthly('2027-02-28T12:00:00Z', '2027-01-31T12:00');
    expect(tree.root.repeatDay).toBe(31);
    const at = (month: number, day: number) => plan(tree, { year: 2027, month, day }, 'Europe/Prague')[0];
    expect(at(4, 30).repeatAnchor).toMatch(/-01-31T/);
    // In the middle of a month there is nothing to remember: that is the new day.
    expect(at(4, 15).repeatAnchor).toBeNull();
    expect(at(1, 31).repeatAnchor).toBeNull();
  });

  it('an ordinary monthly task carries nothing extra', () => {
    expect(monthly('2027-02-15T12:00:00Z', null).root.repeatDay).toBeUndefined();
  });
});

describe('the built-in templates of a day', () => {
  const times = (key: string) => {
    const root = BUILTIN_TEMPLATES.find((b) => b.key === key)?.tree.root;
    if (!root) throw new Error(key);
    return [root, ...root.children].filter((n) => n.due).map((n) => [n.due?.time, n.dueTimed]);
  };

  it('keep their times of day', () => {
    const daily = [...times('daily-schedule'), ...times('daily-checklist')];
    expect(daily.length).toBeGreaterThan(6);
    expect(daily.every(([, timed]) => timed === true)).toBe(true);
    expect(daily).toContainEqual(['07:00', true]);
  });

  it('the book has whole days only', () => {
    expect(times('book').every(([, timed]) => !timed)).toBe(true);
  });
});
