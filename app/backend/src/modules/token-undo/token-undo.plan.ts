import { matchesShown } from '../../common/diff-fields';
import type { Activity } from '../activity/activity.entity';
import { MAX_DESCRIPTION } from '../node/dto/node.dto';

/** One request that undoes (part of) an entry, made as the signed-in user through the app's own REST API. */
export interface UndoOp {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: Record<string, unknown>;
  /** A removed checklist item put back ticked: tick the new item (`<path>/<its id>`) afterwards, as none is created ticked. */
  tickCreatedItem?: boolean;
}

/** Why an entry is left as it is. The UI words each code. */
export type UndoSkipReason =
  /** Someone else (or the user in the app, or another token) changed the same thing since. */
  | 'changed_since'
  /** The task, project or idea is gone: emptied from the trash, or deleted for good. */
  | 'gone'
  /** Its task, project or idea is in the trash now: restore it first. */
  | 'in_trash'
  /** Already as it was (e.g. restored by hand). */
  | 'already_undone'
  /** This kind of change cannot be undone here (or was logged before undo existed). */
  | 'not_undoable'
  /** It would take along something older the token moved in below it: undo that move too. */
  | 'holds_moved'
  /** Not chosen. */
  | 'not_selected';

export interface PlannedUndo {
  entry: Activity;
  status: 'undo' | 'skip';
  reason?: UndoSkipReason;
  /** Undone together with the task, project or idea the token created (deleting that covers it). */
  withNode?: boolean;
  /** Entries whose undoing takes something out from below what this one deletes: only once they are done. */
  after?: number[];
  /** Fields of an update that cannot be put back (they stay as they are). */
  keptFields?: string[];
  ops: UndoOp[];
}

/** What a node looks like now: its fields, and whether it is live, in the trash, or gone. */
export interface NodeNow {
  state: 'live' | 'trash' | 'gone';
  fields: Record<string, unknown>;
}

/** Fields `PUT /tasks/:id` and `PUT /projects/:id` take as they are stored (parentId and isArchived have own routes). */
const COMMON_FIELDS = [
  'description',
  'status',
  'dueDate',
  'startDate',
  'dueHasTime',
  'startHasTime',
  'priority',
  'percentDone',
  'repeatMode',
  'repeatAfter',
  'repeatWeekdays',
  'repeatUntil',
  'repeatCount',
  'repeatResetSubtasks',
  'bucketId',
];
const REVERTIBLE: Record<string, Set<string>> = {
  task: new Set([...COMMON_FIELDS, 'title', 'isChecklist']),
  project: new Set([...COMMON_FIELDS, 'name']),
  // PUT /ideas/:id: description = its text, status = done, parentId = its project.
  idea: new Set(['description', 'status', 'parentId']),
};

type Change = { from: unknown; to: unknown };
const isChange = (v: unknown): v is Change => typeof v === 'object' && v !== null && 'from' in v && 'to' in v;
/** What happened to the node itself (`created`, `updated`, ...); null for things around it (`comment.created`). */
const kindOf = (e: Pick<Activity, 'action' | 'nodeType'>): string | null =>
  e.action.startsWith(`${e.nodeType}.`) ? e.action.slice(e.nodeType.length + 1) : null;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

/**
 * Work out how to undo a token's changes, newest first, without changing anything. `entries` are the token's
 * activity entries (newest first); `others` are entries on the same nodes made by anyone else after the oldest of
 * them; `now` is the current state of every node involved (by id); `subtrees` the live nodes below each node the
 * token created or restored (undoing that sends them to the trash with it). Only `selected` entries are undone; the rest keep their effect and may block older ones.
 */
export function planUndo(
  entries: Activity[],
  others: Activity[],
  now: Map<number, NodeNow>,
  subtrees: Map<number, number[]>,
  selected?: Set<number>,
): PlannedUndo[] {
  // Leaving one entry as it is can bring back others that would have gone with it, so plan again until it holds.
  const holding = new Set<number>();
  for (;;) {
    const plan = planOnce(entries, others, now, subtrees, selected, holding);
    const before = holding.size;
    for (const p of plan) {
      if (p.status !== 'undo' || !p.ops.some((op) => op.method === 'DELETE')) continue;
      const kind = kindOf(p.entry);
      if (kind !== 'created' && kind !== 'restored') continue;
      const moves = movedIn(p.entry, entries, subtrees.get(p.entry.nodeId) ?? []);
      const undone = (id: number) => plan.some((o) => o.entry.id === id && o.status === 'undo');
      if (!moves.every(undone)) holding.add(p.entry.id);
      else if (moves.length) p.after = moves;
    }
    if (holding.size === before) return plan;
  }
}

/**
 * The token's own moves that brought something it did not create to below `e`'s node (`tree`) after `e`: for each
 * such task or project the first one, whose undoing takes it back out.
 */
function movedIn(e: Activity, entries: Activity[], tree: number[]): number[] {
  const inside = new Set([e.nodeId, ...tree]);
  const created = new Set(entries.filter((o) => kindOf(o) === 'created').map((o) => o.nodeId));
  const first = new Map<number, { id: number; from: unknown }>();
  // Newest first, so the last one seen of a node is the oldest.
  for (const o of entries) {
    if (o.id <= e.id || !tree.includes(o.nodeId) || created.has(o.nodeId) || kindOf(o) !== 'updated') continue;
    const parent = o.changes?.parentId;
    if (isChange(parent)) first.set(o.nodeId, { id: o.id, from: parent.from });
  }
  return [...first.values()].filter((m) => !inside.has(Number(m.from))).map((m) => m.id);
}

/** One round of `planUndo`; the entries in `holding` are left as they are (`holds_moved`). */
function planOnce(
  entries: Activity[],
  others: Activity[],
  now: Map<number, NodeNow>,
  subtrees: Map<number, number[]>,
  selected: Set<number> | undefined,
  holding: Set<number>,
): PlannedUndo[] {
  // What the state will be once the newer entries are undone, field by field (starts as it is now).
  const sim = new Map<number, NodeNow>();
  const stateOf = (nodeId: number): NodeNow => {
    let s = sim.get(nodeId);
    if (!s) {
      const current = now.get(nodeId);
      s = { state: current?.state ?? 'gone', fields: { ...(current?.fields ?? {}) } };
      sim.set(nodeId, s);
    }
    return s;
  };
  const isSelected = (e: Activity) => !selected || selected.has(e.id);
  const changedBy = (e: Activity, nodeIds: number[], match: (o: Activity) => boolean = () => true) =>
    others.some((o) => o.id > e.id && nodeIds.includes(o.nodeId) && match(o));

  // Nodes the token created that will be deleted again: what it did to them since goes with them.
  const removedWithNode = new Set<number>();
  for (const e of entries) {
    if (kindOf(e) !== 'created' || !isSelected(e) || holding.has(e.id)) continue;
    const tree = [e.nodeId, ...(subtrees.get(e.nodeId) ?? [])];
    if (!changedBy(e, tree)) removedWithNode.add(e.nodeId);
  }

  return entries.map((e): PlannedUndo => {
    const skip = (reason: UndoSkipReason): PlannedUndo => ({ entry: e, status: 'skip', reason, ops: [] });
    if (!isSelected(e)) return skip('not_selected');
    if (holding.has(e.id)) return skip('holds_moved');
    const kind = kindOf(e);
    const type = e.nodeType;
    const node = stateOf(e.nodeId);
    const changes = e.changes ?? {};
    const undo = e.undoData ?? {};

    if (kind === 'created') {
      if (!removedWithNode.has(e.nodeId)) return skip('changed_since');
      if (node.state !== 'live') return { entry: e, status: 'undo', withNode: true, ops: [] };
      node.state = 'trash';
      const path = type === 'idea' ? `/ideas/${e.nodeId}` : `/nodes/${e.nodeId}`;
      return { entry: e, status: 'undo', ops: [{ method: 'DELETE', path }] };
    }
    if (removedWithNode.has(e.nodeId)) return { entry: e, status: 'undo', withNode: true, ops: [] };

    if (kind === 'deleted' || kind === 'restored') {
      const wanted = kind === 'deleted' ? 'trash' : 'live';
      if (node.state === 'gone') return skip('gone');
      if (node.state !== wanted) return skip('already_undone');
      // Undoing a restore sends everything below to the trash too, also what others added or changed since.
      const affected = kind === 'restored' ? [e.nodeId, ...(subtrees.get(e.nodeId) ?? [])] : [e.nodeId];
      if (changedBy(e, affected)) return skip('changed_since');
      node.state = kind === 'deleted' ? 'live' : 'trash';
      if (kind === 'restored') {
        const path = type === 'idea' ? `/ideas/${e.nodeId}` : `/nodes/${e.nodeId}`;
        return { entry: e, status: 'undo', ops: [{ method: 'DELETE', path }] };
      }
      const path = type === 'idea' ? `/ideas/${e.nodeId}/restore` : `/trash/${e.nodeId}/restore`;
      return { entry: e, status: 'undo', ops: [{ method: 'POST', path, body: {} }] };
    }

    // Everything else changes a node that must be there.
    if (node.state === 'gone') return skip('gone');
    if (node.state === 'trash') return skip('in_trash');

    if (kind === 'updated') return planUpdate(e, node, changes, undo, others);

    // The rest is undone when nothing of the same kind happened to that node since.
    if (changedBy(e, [e.nodeId], (o) => o.action === e.action && sameTarget(e, o))) return skip('changed_since');
    const ops = inverseOps(e, changes, undo);
    return ops ? { entry: e, status: 'undo', ops } : skip('not_undoable');
  });
}

/** Put the changed fields back, each only if no one changed it since and it still holds what the token set. */
function planUpdate(
  e: Activity,
  node: NodeNow,
  changes: Record<string, unknown>,
  undo: Record<string, unknown>,
  others: Activity[],
): PlannedUndo {
  // Somebody else's project that came out of a deleted one: only its owner may put it into another again.
  if (undo.movedOut) return { entry: e, status: 'skip', reason: 'not_undoable', ops: [] };
  const full = (undo.before ?? {}) as Record<string, unknown>;
  const fields = Object.entries(changes).filter((c): c is [string, Change] => isChange(c[1]));
  if (!fields.length) return { entry: e, status: 'skip', reason: 'not_undoable', ops: [] };
  const touchedSince = (field: string) =>
    others.some(
      (o) => o.id > e.id && o.nodeId === e.nodeId && o.action === e.action && o.changes && field in o.changes,
    );
  const kept: string[] = [];
  const back: Record<string, unknown> = {};
  for (const [field, { from, to }] of fields) {
    const special = field === 'parentId' || field === 'isArchived';
    if (!special && !REVERTIBLE[e.nodeType]?.has(field)) {
      kept.push(field);
      continue;
    }
    if (touchedSince(field) || !matchesShown(node.fields[field], to)) {
      return { entry: e, status: 'skip', reason: 'changed_since', ops: [] };
    }
    back[field] = field in full ? full[field] : from;
  }
  // Switching back replaces the items (or drops them): not over somebody else's work on them.
  const switched = 'isChecklist' in back;
  if (switched && others.some((o) => o.id > e.id && o.nodeId === e.nodeId && o.action === 'task.checklist_changed')) {
    return { entry: e, status: 'skip', reason: 'changed_since', ops: [] };
  }
  if (!Object.keys(back).length) return { entry: e, status: 'skip', reason: 'not_undoable', ops: [] };
  Object.assign(node.fields, back);

  const ops: UndoOp[] = [];
  const { parentId, isArchived, ...rest } = back;
  if (e.nodeType === 'idea') {
    const body: Record<string, unknown> = {};
    if ('description' in rest) body.text = rest.description ?? '';
    if ('status' in rest) body.done = rest.status === 'done';
    if ('parentId' in back) body.projectId = parentId ?? null;
    ops.push({ method: 'PUT', path: `/ideas/${e.nodeId}`, body });
  } else {
    // Unarchive first: an archived node is read-only. Archive again last.
    if (isArchived === false) ops.push({ method: 'PATCH', path: `/nodes/${e.nodeId}/unarchive`, body: {} });
    const path = `/${e.nodeType === 'project' ? 'projects' : 'tasks'}/${e.nodeId}`;
    const put = (body: Record<string, unknown>) => {
      // A text made from a checklist can be longer than a request may write: the server takes it from the entry.
      const { description: text, ...others } = body;
      const long = typeof text === 'string' && text.length > MAX_DESCRIPTION;
      const sent = long ? others : body;
      if (Object.keys(sent).length) ops.push({ method: 'PUT', path, body: sent });
      if (long) ops.push({ method: 'POST', path: '/node-revisions/undo-text', body: { entryId: e.id } });
    };
    // A column belongs to one project and stands for a status: both can only come back once the task is there again.
    const { bucketId, status, ...own } = rest;
    const column = {
      ...('bucketId' in rest ? { bucketId } : {}),
      ...('status' in rest ? { status } : {}),
    };
    const later = 'parentId' in back && bucketId != null;
    const { description, ...plain } = own;
    // The switch turns text into items and back, so the text is put back on its own, after it.
    const texts = switched && 'description' in own ? { description } : {};
    put({ ...(switched ? plain : own), ...(later ? {} : column) });
    if (switched && back.isChecklist && undo.checklist) {
      ops.push({ method: 'POST', path: `/tasks/${e.nodeId}/checklist/restore`, body: { entryId: e.id } });
    }
    put(texts);
    if ('parentId' in back) ops.push({ method: 'PATCH', path: `/nodes/${e.nodeId}/move`, body: { parentId } });
    if (later) put(column);
    // Completing a cycle also wrote its history and opened subtasks and items again.
    const cycle = undo.cycle as { completionId?: unknown; subtasks?: unknown; items?: unknown } | undefined;
    if (cycle && num(cycle.completionId)) {
      const { completionId, ...body } = cycle;
      ops.push({ method: 'POST', path: `/tasks/${e.nodeId}/completions/${Number(completionId)}/undo`, body });
    }
    if (isArchived === true) ops.push({ method: 'PATCH', path: `/nodes/${e.nodeId}/archive`, body: {} });
  }
  return { entry: e, status: 'undo', ops, ...(kept.length ? { keptFields: kept } : {}) };
}

const isDocumentChange = (e: Pick<Activity, 'action'>) => e.action.endsWith('.document_changed');

/** Take back what was done to a document: its text or title through its versions, its place, or the trash. */
function documentOps(e: Activity, undo: Record<string, unknown>): UndoOp[] | null {
  const id = num(undo.documentId);
  if (!id) return null;
  const path = `/${e.nodeType === 'idea' ? 'ideas' : 'nodes'}/${e.nodeId}/documents/${id}`;
  switch (undo.op) {
    case 'created':
    case 'restored':
      return [{ method: 'DELETE', path }];
    case 'deleted':
      return [{ method: 'POST', path: `${path}/restore`, body: {} }];
    case 'moved':
      return [{ method: 'PATCH', path: `${path}/order`, body: { afterId: num(undo.afterId) } }];
    case 'edited': {
      const revision = num(undo.revisionId);
      return revision ? [{ method: 'POST', path: `${path}/history/${revision}/restore`, body: {} }] : null;
    }
    default:
      return null;
  }
}

/** Whether a later entry of the same kind is about the same label, item, relation, person or grant. */
function sameTarget(e: Activity, o: Activity): boolean {
  const key = (a: Activity): unknown => {
    const u = a.undoData ?? {};
    // Only a token's entry says which document: one changed in the app counts as the same.
    if (isDocumentChange(a)) return u.documentId;
    const c = a.changes ?? {};
    switch (a.action) {
      case 'task.label_changed':
        return u.labelId;
      case 'task.checklist_changed':
        return u.itemId;
      case 'task.relation_changed':
      case 'project.relation_changed': {
        const r = c.relation;
        const v = (isChange(r) ? (r.to ?? r.from) : null) as Record<string, unknown> | null;
        return v ? `${String(v.kind)}:${String(v.taskId ?? v.projectId)}` : null;
      }
      case 'project.share_changed': {
        const t = c.target as { type?: string; id?: number } | undefined;
        return t ? `${t.type}:${t.id}` : null;
      }
      default:
        return null; // one assignee per task; any later comment or file does not matter, but is still a change
    }
  };
  const mine = key(e);
  const theirs = key(o);
  // Unknown on either side: assume it is the same, so nothing is undone over someone else's change.
  return mine === null || mine === undefined || theirs === null || theirs === undefined || mine === theirs;
}

/** The requests that take back a label, assignee, checklist, relation, attachment, comment or sharing change. */
function inverseOps(e: Activity, changes: Record<string, unknown>, undo: Record<string, unknown>): UndoOp[] | null {
  const t = e.nodeId;
  if (isDocumentChange(e)) return documentOps(e, undo);
  switch (e.action) {
    case 'task.label_changed': {
      const labelId = num(undo.labelId);
      if (!labelId) return null;
      return undo.added
        ? [{ method: 'DELETE', path: `/tasks/${t}/labels/${labelId}` }]
        : [{ method: 'POST', path: `/tasks/${t}/labels`, body: { labelId } }];
    }
    case 'task.assignee_changed': {
      if (!('from' in undo)) return null;
      const from = num(undo.from);
      const to = num(undo.to);
      if (from) return [{ method: 'POST', path: `/tasks/${t}/assignees`, body: { userId: from } }];
      return to ? [{ method: 'DELETE', path: `/tasks/${t}/assignees/${to}` }] : null;
    }
    case 'task.checklist_changed': {
      const itemId = num(undo.itemId);
      const before = (undo.before ?? {}) as { title?: string; done?: boolean; position?: number };
      if (!itemId) return null;
      if (undo.op === 'added') return [{ method: 'DELETE', path: `/tasks/${t}/checklist/${itemId}` }];
      if (undo.op === 'edited') {
        return [
          {
            method: 'PATCH',
            path: `/tasks/${t}/checklist/${itemId}`,
            body: {
              title: before.title,
              done: before.done,
              // Not over a title somebody gave it at the same moment (older entries do not say).
              ...(typeof undo.title === 'string' ? { titleWas: undo.title } : {}),
            },
          },
        ];
      }
      if (undo.op === 'removed' && before.title) {
        const body = {
          title: before.title,
          ...(typeof before.position === 'number' ? { position: before.position } : {}),
        };
        return [
          { method: 'POST', path: `/tasks/${t}/checklist`, body, ...(before.done ? { tickCreatedItem: true } : {}) },
        ];
      }
      return null;
    }
    case 'task.relation_changed':
    case 'project.relation_changed': {
      const r = changes.relation;
      if (!isChange(r)) return null;
      const project = e.action === 'project.relation_changed';
      const base = project ? `/projects/${t}/relations` : `/tasks/${t}/relations`;
      const added = r.from === null;
      const v = (added ? r.to : r.from) as Record<string, unknown> | null;
      const other = num(project ? v?.projectId : v?.taskId);
      if (!v || !other || typeof v.kind !== 'string') return null;
      if (added) return [{ method: 'DELETE', path: `${base}/${v.kind}/${other}` }];
      return [
        { method: 'POST', path: base, body: { kind: v.kind, [project ? 'relatedProjectId' : 'relatedTaskId']: other } },
      ];
    }
    case 'task.attachment_changed': {
      const id = num(undo.attachmentId);
      return id ? [{ method: 'DELETE', path: `/attachments/${id}` }] : null;
    }
    case 'comment.created': {
      const id = num(undo.commentId);
      return id ? [{ method: 'DELETE', path: `/comments/${id}` }] : null;
    }
    case 'project.share_changed': {
      const s = changes.share;
      const target = changes.target as { type?: string; id?: number } | undefined;
      const id = num(target?.id);
      if (!isChange(s) || !id || (target?.type !== 'user' && target?.type !== 'team')) return null;
      const base = `/projects/${t}/${target.type === 'user' ? 'users' : 'teams'}`;
      if (s.from === null) return [{ method: 'DELETE', path: `${base}/${id}` }];
      if (s.to === null) {
        return [
          {
            method: 'POST',
            path: base,
            body: { [target.type === 'user' ? 'userId' : 'teamId']: id, permission: s.from },
          },
        ];
      }
      return [{ method: 'PUT', path: `${base}/${id}`, body: { permission: s.from } }];
    }
    default:
      return null;
  }
}
