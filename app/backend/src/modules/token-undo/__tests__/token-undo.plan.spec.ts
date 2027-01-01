import type { Activity } from '../../activity/activity.entity';
import { planUndo, type NodeNow } from '../token-undo.plan';

let nextId = 1;
/** An activity row; ids grow, so later rows are newer. */
function row(over: Partial<Activity>): Activity {
  return {
    id: nextId++,
    nodeId: 10,
    nodeType: 'task',
    action: 'task.updated',
    actorId: 1,
    apiTokenId: 7,
    changes: null,
    undoData: null,
    ...over,
  } as Activity;
}
const live = (fields: Record<string, unknown> = {}): NodeNow => ({ state: 'live', fields });
const newestFirst = (rows: Activity[]) => [...rows].sort((a, b) => b.id - a.id);

describe('planUndo', () => {
  beforeEach(() => (nextId = 1));

  it('puts changed fields back, full texts included, through the task route', () => {
    const long = 'x'.repeat(300);
    const e = row({
      changes: { title: { from: 'Old', to: 'New' }, description: { from: `${'x'.repeat(200)}…`, to: 'short' } },
      undoData: { before: { description: long } },
    });
    const [p] = planUndo([e], [], new Map([[10, live({ title: 'New', description: 'short' })]]), new Map());
    expect(p).toMatchObject({ status: 'undo' });
    expect(p.ops).toEqual([{ method: 'PUT', path: '/tasks/10', body: { title: 'Old', description: long } }]);
  });

  it('a text longer than a request may write is taken from the entry by the server', () => {
    const changes = { title: { from: 'Old', to: 'New' }, description: { from: 'x…', to: 'short' } };
    const e = row({ changes, undoData: { before: { description: 'x'.repeat(20001) } } });
    const now = new Map([[10, live({ title: 'New', description: 'short' })]]);
    expect(planUndo([e], [], now, new Map())[0].ops).toEqual([
      { method: 'PUT', path: '/tasks/10', body: { title: 'Old' } },
      { method: 'POST', path: '/node-revisions/undo-text', body: { entryId: e.id } },
    ]);
  });

  it('a completed cycle: dates back first, then the completion with what it opened again', () => {
    const cycle = { completionId: 44, repeatZone: 'Europe/Prague', subtasks: [8], items: [31] };
    const e = row({ changes: { repeatCount: { from: 5, to: 4 } }, undoData: { cycle } });
    const [p] = planUndo([e], [], new Map([[10, live({ repeatCount: 4 })]]), new Map());
    expect(p.ops).toEqual([
      { method: 'PUT', path: '/tasks/10', body: { repeatCount: 5 } },
      {
        method: 'POST',
        path: '/tasks/10/completions/44/undo',
        body: { repeatZone: 'Europe/Prague', subtasks: [8], items: [31] },
      },
    ]);
  });

  it('leaves a field someone changed since, by a later entry or a different value now', () => {
    const e = row({ changes: { title: { from: 'Old', to: 'New' } } });
    const other = row({ apiTokenId: null, changes: { title: { from: 'New', to: 'Mine' } } });
    expect(planUndo([e], [other], new Map([[10, live({ title: 'Mine' })]]), new Map())[0]).toMatchObject({
      status: 'skip',
      reason: 'changed_since',
    });
    // Another field changed by someone else does not stand in the way.
    const status = row({ apiTokenId: null, changes: { status: { from: 'open', to: 'done' } } });
    expect(planUndo([e], [status], new Map([[10, live({ title: 'New' })]]), new Map())[0].status).toBe('undo');
    expect(planUndo([e], [], new Map([[10, live({ title: 'Edited outside the log' })]]), new Map())[0].reason).toBe(
      'changed_since',
    );
  });

  it('undoes the same field changed twice by the token, newest first', () => {
    const first = row({ changes: { title: { from: 'A', to: 'B' } } });
    const second = row({ changes: { title: { from: 'B', to: 'C' } } });
    const plan = planUndo(newestFirst([first, second]), [], new Map([[10, live({ title: 'C' })]]), new Map());
    expect(plan.map((p) => p.ops[0]?.body)).toEqual([{ title: 'B' }, { title: 'A' }]);
    // Without the newer one, the older one no longer matches and is left.
    const only = planUndo(
      newestFirst([first, second]),
      [],
      new Map([[10, live({ title: 'C' })]]),
      new Map(),
      new Set([first.id]),
    );
    expect(only.map((p) => p.reason)).toEqual(['not_selected', 'changed_since']);
  });

  it('moves, archives and unarchives through their own routes', () => {
    const moved = row({ nodeType: 'project', action: 'project.updated', changes: { parentId: { from: 3, to: 4 } } });
    const archived = row({
      nodeType: 'project',
      action: 'project.updated',
      nodeId: 11,
      changes: { isArchived: { from: false, to: true } },
    });
    const plan = planUndo(
      newestFirst([moved, archived]),
      [],
      new Map([
        [10, live({ parentId: 4 })],
        [11, live({ isArchived: true })],
      ]),
      new Map(),
    );
    expect(plan.map((p) => p.ops)).toEqual([
      [{ method: 'PATCH', path: '/nodes/11/unarchive', body: {} }],
      [{ method: 'PATCH', path: '/nodes/10/move', body: { parentId: 3 } }],
    ]);
  });

  it('deletes what the token created, and what it did to it goes along', () => {
    const created = row({ action: 'task.created' });
    const renamed = row({ changes: { title: { from: 'a', to: 'b' } } });
    const comment = row({ action: 'comment.created', undoData: { commentId: 5 } });
    const plan = planUndo(
      newestFirst([created, renamed, comment]),
      [],
      new Map([[10, live({ title: 'b' })]]),
      new Map(),
    );
    // Newest first: the comment, the rename, then the task itself.
    expect(plan.map((p) => [p.status, p.withNode ?? false, p.ops])).toEqual([
      ['undo', true, []],
      ['undo', true, []],
      ['undo', false, [{ method: 'DELETE', path: '/nodes/10' }]],
    ]);
    expect(plan.map((p) => p.entry.id)).toEqual([comment.id, renamed.id, created.id]);
  });

  it('does not delete a created task that someone else has worked on, also below it', () => {
    const created = row({ action: 'task.created' });
    const below = row({ nodeId: 20, action: 'task.created', apiTokenId: null, actorId: 2 });
    const plan = planUndo([created], [below], new Map([[10, live()]]), new Map([[10, [20]]]));
    expect(plan[0]).toMatchObject({ status: 'skip', reason: 'changed_since' });
  });

  it('restores what the token deleted while it is in the trash, not after it was emptied or restored', () => {
    const deleted = row({ action: 'task.deleted' });
    const trash: NodeNow = { state: 'trash', fields: {} };
    expect(planUndo([deleted], [], new Map([[10, trash]]), new Map())[0].ops).toEqual([
      { method: 'POST', path: '/trash/10/restore', body: {} },
    ]);
    expect(planUndo([deleted], [], new Map(), new Map())[0].reason).toBe('gone');
    expect(planUndo([deleted], [], new Map([[10, live()]]), new Map())[0].reason).toBe('already_undone');
    const idea = row({ nodeType: 'idea', action: 'idea.deleted' });
    expect(planUndo([idea], [], new Map([[idea.nodeId, trash]]), new Map())[0].ops[0].path).toBe('/ideas/10/restore');
  });

  it('restores a deletion first, then undoes changes made before it', () => {
    const renamed = row({ changes: { title: { from: 'a', to: 'b' } } });
    const deleted = row({ action: 'task.deleted' });
    const plan = planUndo(
      newestFirst([renamed, deleted]),
      [],
      new Map([[10, { state: 'trash', fields: { title: 'b' } }]]),
      new Map(),
    );
    expect(plan.map((p) => p.status)).toEqual(['undo', 'undo']);
    expect(plan[1].ops[0]).toMatchObject({ method: 'PUT', body: { title: 'a' } });
  });

  it('skips changes to a node in the trash, and old entries without undo data', () => {
    const label = row({ action: 'task.label_changed', undoData: { labelId: 3, added: true } });
    expect(planUndo([label], [], new Map([[10, { state: 'trash', fields: {} }]]), new Map())[0].reason).toBe(
      'in_trash',
    );
    const old = row({ action: 'task.label_changed', undoData: null });
    expect(planUndo([old], [], new Map([[10, live()]]), new Map())[0].reason).toBe('not_undoable');
    const link = row({ action: 'task.share_link_created' });
    expect(planUndo([link], [], new Map([[10, live()]]), new Map())[0].reason).toBe('not_undoable');
  });

  it('leaves a project of somebody else that came out of a deleted one where it is', () => {
    const out = row({ changes: { parentId: { from: 3, to: null } }, undoData: { movedOut: true } });
    const now = new Map([[10, { state: 'live' as const, fields: { parentId: null } }]]);
    expect(planUndo([out], [], now, new Map())[0]).toMatchObject({ status: 'skip', reason: 'not_undoable', ops: [] });
  });

  it('a move out of a board column: back into the project first, then into the column', () => {
    const e = row({
      changes: {
        parentId: { from: 3, to: 4 },
        status: { from: 'open', to: 'done' },
        title: { from: 'a', to: 'b' },
        bucketId: { from: 6, to: null },
      },
    });
    const now = new Map([[10, live({ parentId: 4, status: 'done', title: 'b', bucketId: null })]]);
    expect(planUndo([e], [], now, new Map())[0].ops).toEqual([
      { method: 'PUT', path: '/tasks/10', body: { title: 'a' } },
      { method: 'PATCH', path: '/nodes/10/move', body: { parentId: 3 } },
      { method: 'PUT', path: '/tasks/10', body: { bucketId: 6, status: 'open' } },
    ]);
  });

  it('a completion puts the card back into its column', () => {
    const e = row({ changes: { status: { from: 'open', to: 'done' }, bucketId: { from: 6, to: null } } });
    expect(planUndo([e], [], new Map([[10, live({ status: 'done', bucketId: null })]]), new Map())[0].ops).toEqual([
      { method: 'PUT', path: '/tasks/10', body: { bucketId: 6, status: 'open' } },
    ]);
  });

  describe('a switch between checklist and text', () => {
    const toText = () =>
      row({
        changes: { isChecklist: { from: true, to: false }, description: { from: 'Intro', to: 'Intro…' } },
        undoData: { before: { description: 'Intro' }, checklist: [{ id: 1, title: 'a' }] },
      });
    const now = new Map([[10, live({ isChecklist: false, description: 'Intro…' })]]);

    it('puts the kept items back, and the text on its own after them', () => {
      const e = toText();
      expect(planUndo([e], [], now, new Map())[0].ops).toEqual([
        { method: 'PUT', path: '/tasks/10', body: { isChecklist: true } },
        { method: 'POST', path: '/tasks/10/checklist/restore', body: { entryId: e.id } },
        { method: 'PUT', path: '/tasks/10', body: { description: 'Intro' } },
      ]);
    });

    it('to a checklist: back to text without doubling it, unless somebody changed the items since', () => {
      const e = row({
        changes: { isChecklist: { from: false, to: true }, description: { from: '- a', to: '' } },
        undoData: { before: { description: '- a' } },
      });
      const list = new Map([[10, live({ isChecklist: true, description: '' })]]);
      expect(planUndo([e], [], list, new Map())[0].ops).toEqual([
        { method: 'PUT', path: '/tasks/10', body: { isChecklist: false } },
        { method: 'PUT', path: '/tasks/10', body: { description: '- a' } },
      ]);
      const theirs = row({ action: 'task.checklist_changed', apiTokenId: null });
      expect(planUndo([e], [theirs], list, new Map())[0]).toMatchObject({ status: 'skip', reason: 'changed_since' });
    });
  });

  it('takes back labels, assignees, checklist items, relations, files, comments and sharing', () => {
    const cases: [Partial<Activity>, unknown][] = [
      [
        { action: 'task.label_changed', undoData: { labelId: 3, added: true } },
        [{ method: 'DELETE', path: '/tasks/10/labels/3' }],
      ],
      [
        { action: 'task.label_changed', undoData: { labelId: 3, added: false } },
        [{ method: 'POST', path: '/tasks/10/labels', body: { labelId: 3 } }],
      ],
      [
        { action: 'task.assignee_changed', undoData: { from: null, to: 4 } },
        [{ method: 'DELETE', path: '/tasks/10/assignees/4' }],
      ],
      [
        { action: 'task.assignee_changed', undoData: { from: 2, to: 4 } },
        [{ method: 'POST', path: '/tasks/10/assignees', body: { userId: 2 } }],
      ],
      [
        { action: 'task.checklist_changed', undoData: { op: 'added', itemId: 8 } },
        [{ method: 'DELETE', path: '/tasks/10/checklist/8' }],
      ],
      [
        {
          action: 'task.checklist_changed',
          undoData: { op: 'edited', itemId: 8, before: { title: 'a', done: false } },
        },
        [{ method: 'PATCH', path: '/tasks/10/checklist/8', body: { title: 'a', done: false } }],
      ],
      [
        {
          action: 'task.checklist_changed',
          undoData: { op: 'edited', itemId: 8, before: { title: 'a', done: false }, title: 'b' },
        },
        [{ method: 'PATCH', path: '/tasks/10/checklist/8', body: { title: 'a', done: false, titleWas: 'b' } }],
      ],
      [
        {
          action: 'task.checklist_changed',
          undoData: { op: 'removed', itemId: 8, before: { title: 'a', done: true, position: 2 } },
        },
        [{ method: 'POST', path: '/tasks/10/checklist', body: { title: 'a', position: 2 }, tickCreatedItem: true }],
      ],
      [
        { action: 'task.relation_changed', changes: { relation: { from: null, to: { kind: 'blocks', taskId: 12 } } } },
        [{ method: 'DELETE', path: '/tasks/10/relations/blocks/12' }],
      ],
      [
        {
          action: 'project.relation_changed',
          nodeType: 'project',
          changes: { relation: { from: { kind: 'related', projectId: 12 }, to: null } },
        },
        [{ method: 'POST', path: '/projects/10/relations', body: { kind: 'related', relatedProjectId: 12 } }],
      ],
      [
        { action: 'task.attachment_changed', undoData: { attachmentId: 6 } },
        [{ method: 'DELETE', path: '/attachments/6' }],
      ],
      [{ action: 'comment.created', undoData: { commentId: 5 } }, [{ method: 'DELETE', path: '/comments/5' }]],
      [
        {
          action: 'project.share_changed',
          nodeType: 'project',
          changes: { share: { from: null, to: 'write' }, target: { type: 'user', id: 4 } },
        },
        [{ method: 'DELETE', path: '/projects/10/users/4' }],
      ],
      [
        {
          action: 'project.share_changed',
          nodeType: 'project',
          changes: { share: { from: 'read', to: null }, target: { type: 'team', id: 2 } },
        },
        [{ method: 'POST', path: '/projects/10/teams', body: { teamId: 2, permission: 'read' } }],
      ],
      [
        {
          action: 'project.share_changed',
          nodeType: 'project',
          changes: { share: { from: 'read', to: 'admin' }, target: { type: 'user', id: 4 } },
        },
        [{ method: 'PUT', path: '/projects/10/users/4', body: { permission: 'read' } }],
      ],
    ];
    for (const [over, ops] of cases) {
      expect(planUndo([row(over)], [], new Map([[10, live()]]), new Map())[0].ops).toEqual(ops);
    }
  });

  it('leaves a label someone else changed on that task since, but not because of another label', () => {
    const e = row({ action: 'task.label_changed', undoData: { labelId: 3, added: true } });
    const same = row({ action: 'task.label_changed', apiTokenId: null, undoData: null });
    expect(planUndo([e], [same], new Map([[10, live()]]), new Map())[0].reason).toBe('changed_since');
    const otherLabel = row({ action: 'task.label_changed', apiTokenId: 9, undoData: { labelId: 4, added: true } });
    expect(planUndo([e], [otherLabel], new Map([[10, live()]]), new Map())[0].status).toBe('undo');
  });

  it('turns an idea back through its own route', () => {
    const e = row({
      nodeType: 'idea',
      action: 'idea.updated',
      changes: { description: { from: 'old', to: 'new' }, status: { from: null, to: 'done' } },
    });
    expect(planUndo([e], [], new Map([[10, live({ description: 'new', status: 'done' })]]), new Map())[0].ops).toEqual([
      { method: 'PUT', path: '/ideas/10', body: { text: 'old', done: false } },
    ]);
  });

  it('puts back what it can of an update and names the rest', () => {
    const e = row({ changes: { title: { from: 'a', to: 'b' }, position: { from: 1, to: 2 } } });
    expect(planUndo([e], [], new Map([[10, live({ title: 'b' })]]), new Map())[0]).toMatchObject({
      status: 'undo',
      keptFields: ['position'],
    });
  });

  it('leaves a restored item alone once someone else worked below it since', () => {
    const e = row({ nodeType: 'project', action: 'project.restored' });
    const now = new Map([[10, live()]]);
    const mine = planUndo([e], [], now, new Map([[10, [11, 12]]]));
    expect(mine[0].ops).toEqual([{ method: 'DELETE', path: '/nodes/10' }]);
    const added = row({ nodeId: 12, action: 'task.created', apiTokenId: null, actorId: 2 });
    expect(planUndo([e], [added], now, new Map([[10, [11, 12]]]))[0]).toMatchObject({
      status: 'skip',
      reason: 'changed_since',
    });
    // Something elsewhere does not stand in the way.
    expect(planUndo([e], [added], now, new Map([[10, [11]]]))[0].status).toBe('undo');
  });

  describe('a created or restored item with something older moved into it by the token', () => {
    const setup = (action: 'task.created' | 'task.restored') => {
      const made = row({ action });
      const edited = row({ changes: { title: { from: 'a', to: 'b' } } });
      const moved = row({ nodeId: 11, changes: { parentId: { from: 3, to: 10 } } });
      const now = new Map([
        [10, live({ title: 'b' })],
        [11, live({ parentId: 10 })],
      ]);
      const entries = newestFirst([made, edited, moved]);
      const plan = (selected?: Activity[]) =>
        planUndo(entries, [], now, new Map([[10, [11]]]), selected && new Set(selected.map((e) => e.id)));
      return { made, edited, moved, plan };
    };

    it.each(['task.created', 'task.restored'] as const)('%s: moves it back out first', (action) => {
      const { moved, plan } = setup(action);
      const [first, , last] = plan();
      expect(first.ops).toEqual([{ method: 'PATCH', path: '/nodes/11/move', body: { parentId: 3 } }]);
      expect(last).toMatchObject({ status: 'undo', after: [moved.id], ops: [{ method: 'DELETE', path: '/nodes/10' }] });
    });

    it.each(['task.created', 'task.restored'] as const)('%s: stays when the move was not chosen', (action) => {
      const { made, edited, plan } = setup(action);
      const [, second, last] = plan([made, edited]);
      expect(last).toMatchObject({ status: 'skip', reason: 'holds_moved', ops: [] });
      // The other change to it no longer goes with it, so it is undone by itself.
      expect(second.ops).toEqual([{ method: 'PUT', path: '/tasks/10', body: { title: 'a' } }]);
    });

    it('is not held by what the token created itself, nor by moves within it', () => {
      const made = row({ action: 'task.created' });
      const child = row({ nodeId: 11, action: 'task.created' });
      const into = row({ nodeId: 11, changes: { parentId: { from: null, to: 10 } } });
      // 12 came with 10 (an import logs only its root) and was only moved around in it.
      const within = row({ nodeId: 12, changes: { parentId: { from: 10, to: 11 } } });
      const now = new Map([10, 11, 12].map((id) => [id, live({ parentId: id === 12 ? 11 : 10 })]));
      const subtrees = new Map([
        [10, [11, 12]],
        [11, [12]],
      ]);
      const plan = planUndo(newestFirst([made, child, into, within]), [], now, subtrees, new Set([made.id]));
      expect(plan.at(-1)).toMatchObject({ status: 'undo', ops: [{ method: 'DELETE', path: '/nodes/10' }] });
    });
  });

  it('changes of documents: text through the version before, place, trash and back, on the routes of their item', () => {
    const change = (op: string, more: object = {}, over: Partial<Activity> = {}) =>
      row({ action: 'task.document_changed', undoData: { op, documentId: 5, ...more }, ...over });
    const idea = { nodeId: 30, nodeType: 'idea', action: 'idea.document_changed' };
    const entries = newestFirst([
      change('created'),
      change('edited', { revisionId: 8 }),
      change('moved', { afterId: null }),
      change('deleted', {}, idea),
      change('purged'),
    ]);
    const now = new Map([
      [10, live()],
      [30, live()],
    ]);
    expect(planUndo(entries, [], now, new Map()).map((p) => p.ops)).toEqual([
      [],
      [{ method: 'POST', path: '/ideas/30/documents/5/restore', body: {} }],
      [{ method: 'PATCH', path: '/nodes/10/documents/5/order', body: { afterId: null } }],
      [{ method: 'POST', path: '/nodes/10/documents/5/history/8/restore', body: {} }],
      [{ method: 'DELETE', path: '/nodes/10/documents/5' }],
    ]);
  });

  it('a document is left alone when somebody changed one of that item since, unless it was surely another one', () => {
    const edit = row({
      action: 'task.document_changed',
      undoData: { op: 'edited', documentId: 5, revisionId: 8 },
    });
    const now = new Map([[10, live()]]);
    // Changed in the app: the entry does not say which one.
    const inApp = row({ action: 'task.document_changed' });
    expect(planUndo([edit], [inApp], now, new Map())[0]).toMatchObject({ status: 'skip', reason: 'changed_since' });
    const other = row({ action: 'task.document_changed', undoData: { op: 'edited', documentId: 6 } });
    expect(planUndo([edit], [other], now, new Map())[0].status).toBe('undo');
  });
});
