import { BadRequestException } from '@nestjs/common';
import { NodeStatus, RepeatMode } from '../../node/node.entity';
import { parseDay, plan } from '../../template/template-tree';
import { MAX_LABELS_PER_NODE } from '../../template/template.types';
import { toTemplateTree } from '../import-tree';
import { MAX_COMMENTS_PER_NODE, MAX_IMPORT_BUCKETS, MAX_IMPORT_NODES, type ImportNode } from '../import.types';

const TZ = 'Europe/Prague';
const titles = (s: NodeStatus) => `default ${s}`;
const task = (over: Partial<ImportNode> = {}): ImportNode => ({ type: 'task', title: 'T', children: [], ...over });
const project = (children: ImportNode[], over: Partial<ImportNode> = {}): ImportNode => ({
  type: 'project',
  title: 'P',
  children,
  ...over,
});

describe('toTemplateTree', () => {
  it('puts every date back where it was when laid out from its start date', () => {
    const due = new Date('2026-12-05T16:30:00Z');
    const start = new Date('2026-11-30T08:00:00Z');
    const late = new Date('2027-03-29T12:00:00Z'); // after the switch to summer time
    const res = toTemplateTree(
      project([
        task({ start, due, startTimed: true, dueTimed: true }),
        task({ due: late, children: [task({ due: start })] }),
      ]),
      TZ,
      titles,
    );
    expect(res.startDate).toBe('2026-11-30');
    const laid = plan(res.tree, parseDay(res.startDate as string), TZ);
    expect(laid.map((p) => [p.startDate?.toISOString() ?? null, p.dueDate?.toISOString() ?? null])).toEqual([
      [null, null],
      [start.toISOString(), due.toISOString()],
      [null, late.toISOString()],
      // Without a time only the day counts.
      [null, '2026-11-30T12:00:00.000Z'],
    ]);
    expect(res).toMatchObject({ projects: 1, tasks: 3 });
  });

  it('cleans texts, priorities, progress and labels; drops a start after the due date', () => {
    const res = toTemplateTree(
      project([
        task({
          title: '  ' + 'x'.repeat(300),
          description: '   ',
          priority: 9,
          percentDone: 140,
          start: new Date('2026-12-10T12:00:00Z'),
          due: new Date('2026-12-01T12:00:00Z'),
          labels: [
            { title: 'Bug', color: 'red' },
            { title: 'bug', color: '#ff0000' },
            { title: ' ' },
            { title: 'UI', color: '#abc' },
          ],
          comments: ['  ', 'hello'],
        }),
        task({ title: '', priority: 0, percentDone: -5 }),
      ]),
      TZ,
      titles,
    );
    const [a, b] = res.tree.root.children;
    expect(a.title).toHaveLength(255);
    expect(a.description).toBeNull();
    expect(a.priority).toBe(5);
    expect(a.percentDone).toBe(100);
    expect(a.start).toBeUndefined();
    expect(a.due).toBeDefined();
    expect(a.labels).toEqual([
      { title: 'Bug', color: null },
      { title: 'UI', color: '#abc' },
    ]);
    expect(a.comments).toEqual(['hello']);
    expect(b.title).toBe('—');
    expect(b.priority).toBeNull();
    expect(b.percentDone).toBe(0);
  });

  it('keeps at most MAX_LABELS_PER_NODE labels on a task', () => {
    const many = Array.from({ length: 3000 }, (_, i) => ({ title: `lbl${i}` }));
    const res = toTemplateTree(project([task({ title: 'T', labels: many })]), TZ, titles);
    expect(res.tree.root.children[0].labels).toHaveLength(MAX_LABELS_PER_NODE);
  });

  it('completes the columns and keeps a placement only when the status matches', () => {
    const res = toTemplateTree(
      project(
        [
          task({ bucket: 0 }),
          task({ bucket: 1, status: NodeStatus.DONE }),
          task({ bucket: 0, status: NodeStatus.DONE }),
          task({ bucket: 7 }),
        ],
        {
          buckets: [
            { title: 'Backlog', status: NodeStatus.OPEN, limit: 3 },
            { title: 'Shipped', status: NodeStatus.DONE, limit: null },
          ],
        },
      ),
      TZ,
      titles,
    );
    expect(res.tree.root.buckets).toEqual([
      { title: 'Backlog', status: NodeStatus.OPEN, limit: 3 },
      { title: 'Shipped', status: NodeStatus.DONE, limit: null },
      { title: 'default in_progress', status: NodeStatus.IN_PROGRESS, limit: null },
    ]);
    expect(res.tree.root.children.map((c) => c.bucket)).toEqual([0, 1, undefined, undefined]);
    expect(res.tree.root.children.map((c) => c.status)).toEqual(['open', 'done', 'done', 'open']);
  });

  it('keeps at most MAX_IMPORT_BUCKETS columns; cards of further ones lose only their placement', () => {
    const buckets = Array.from({ length: 5000 }, (_, i) => ({ title: `B${i}`, status: NodeStatus.OPEN, limit: null }));
    const res = toTemplateTree(project([task({ bucket: 0 }), task({ bucket: 4999 })], { buckets }), TZ, titles);
    expect(res.tree.root.buckets).toHaveLength(MAX_IMPORT_BUCKETS + 2); // plus the two statuses the file lacks
    expect(res.tree.root.children.map((c) => c.bucket)).toEqual([0, undefined]);
  });

  it('keeps which dates have a time of day, and only for dates that are there', () => {
    const res = toTemplateTree(
      project([
        task({ due: new Date('2026-12-05T13:00:00Z'), dueTimed: true, startTimed: true }),
        task({ due: new Date('2026-12-06T11:00:00Z') }),
      ]),
      TZ,
      titles,
    );
    const [timed, whole] = res.tree.root.children;
    expect(timed.dueTimed).toBe(true);
    expect(timed.startTimed).toBeUndefined();
    expect(whole.dueTimed).toBeUndefined();
  });

  it('keeps an afternoon start on the whole day a task is due', () => {
    const noon = new Date('2026-12-05T12:00:00Z');
    const start = new Date('2026-12-05T13:00:00Z');
    const tree = (over: Partial<ImportNode>) =>
      toTemplateTree(project([task({ start, due: noon, startTimed: true, ...over })]), TZ, titles).tree.root
        .children[0];
    expect(tree({}).start).toBeDefined();
    expect(tree({ dueTimed: true }).start).toBeUndefined();
  });

  it('keeps a sane repeat rule and ignores a broken one', () => {
    const res = toTemplateTree(
      project([
        task({ repeat: { mode: RepeatMode.WEEKLY, after: 2, weekdays: '1,3' } }),
        task({ repeat: { mode: RepeatMode.DEFAULT, after: 0.5 } }),
      ]),
      TZ,
      titles,
    );
    expect(res.tree.root.children[0]).toMatchObject({ repeatMode: 'weekly', repeatAfter: 2, repeatWeekdays: '1,3' });
    expect(res.tree.root.children[1].repeatAfter).toBeUndefined();
  });

  it('refuses an empty import and one that is too large', () => {
    expect(() => toTemplateTree(project([]), TZ, titles)).toThrow(BadRequestException);
    const many = project(Array.from({ length: MAX_IMPORT_NODES }, () => task()));
    expect(() => toTemplateTree(many, TZ, titles)).toThrow('too many items');
  });
});

describe('what does not fit is reported', () => {
  const plan = (t: Partial<ImportNode>, over: Partial<ImportNode> = {}) => {
    const skipped: Record<string, number> = {};
    const res = toTemplateTree(project([task(t)], over), TZ, titles, (reason, count = 1) => {
      skipped[reason] = (skipped[reason] ?? 0) + count;
    });
    return { node: res.tree.root.children[0], skipped };
  };

  it('texts that had to be cut, and labels and comments over the limit', () => {
    expect(plan({ title: 'T'.repeat(300), description: 'd'.repeat(30000) }).skipped).toEqual({ shortened: 2 });
    expect(plan({ title: 'T'.repeat(255) }).skipped).toEqual({});
    const comments = Array.from({ length: MAX_COMMENTS_PER_NODE + 5 }, () => 'c');
    expect(plan({ comments }).skipped).toEqual({ overLimit: 5 });
  });

  it('a start after the due date is left out; the same day without a time is fine', () => {
    const late = plan({ start: new Date('2027-05-02T12:00:00Z'), due: new Date('2027-05-01T12:00:00Z') });
    expect(late.skipped).toEqual({ startAfterDue: 1 });
    expect(late.node.start).toBeUndefined();
    expect(late.node.due).toBeDefined();
    const same = plan({ start: new Date('2027-05-01T12:00:00Z'), due: new Date('2027-05-01T12:00:00Z') });
    expect(same.skipped).toEqual({});
    expect(same.node.start).toBeDefined();
  });

  it('a column that stands for another status than the task has', () => {
    const buckets = [{ title: 'Backlog', status: NodeStatus.OPEN, limit: null }];
    expect(plan({ bucket: 0, status: NodeStatus.DONE }, { buckets }).skipped).toEqual({ column: 1 });
    expect(plan({ bucket: 0 }, { buckets }).skipped).toEqual({});
  });
});
