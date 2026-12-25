import { BadRequestException } from '@nestjs/common';
import { NodeStatus, RepeatMode } from '../../node/node.entity';
import { IMPORT_UNREADABLE, type ImportNode, type ImportParser, type Skip } from '../import.types';
import { htmlToText } from '../html-text';
import { arr, assertItemCount, isObject, nestByParent, num, parseJson, statusFromName, str } from './common';
import { parseExportDate } from './dates';

const DAY = 86400;

function repeatOf(t: Record<string, unknown>, skip: Skip): ImportNode['repeat'] {
  const after = num(t.repeat_after) ?? 0;
  const mode = num(t.repeat_mode) ?? 0;
  if (mode === 1) return { mode: RepeatMode.MONTHLY, after: 1 };
  if (after <= 0) return null;
  if (after % DAY !== 0) {
    skip('repeat');
    return null;
  }
  return { mode: mode === 2 ? RepeatMode.FROM_CURRENT_DATE : RepeatMode.DEFAULT, after: after / DAY };
}

/** The columns of a project's board, and the column each task is in. */
interface Board {
  buckets: NonNullable<ImportNode['buckets']>;
  /** Task id to the index in `buckets`. */
  columnOf: Map<number, number>;
}

/**
 * A project's first Kanban view that has columns (`views`, `buckets` and `task_buckets` of the export). The view's
 * done bucket stands for done, the others for what their name says.
 */
function boardOf(p: Record<string, unknown>): Board {
  const all = arr(p.buckets).filter(isObject);
  const views = arr(p.views)
    .filter(isObject)
    .filter((v) => v.view_kind === 'kanban');
  const used = new Set(all.map((b) => num(b.project_view_id)));
  const view = views.find((v) => used.has(num(v.id)));
  const viewId = view ? num(view.id) : (num(all[0]?.project_view_id) ?? null);
  const done = num(view?.done_bucket_id);
  const own = all
    .filter((b) => num(b.project_view_id) === viewId)
    .sort((a, b) => (num(a.position) ?? 0) - (num(b.position) ?? 0));
  const index = new Map(own.map((b, i) => [num(b.id), i]));
  const columnOf = new Map<number, number>();
  for (const t of arr(p.task_buckets).filter(isObject)) {
    const [task, column] = [num(t.task_id), index.get(num(t.bucket_id))];
    if (task !== null && column !== undefined) columnOf.set(task, column);
  }
  const buckets = own.map((b) => ({
    title: str(b.title),
    status: done && num(b.id) === done ? NodeStatus.DONE : statusFromName(str(b.title)),
    limit: num(b.limit) || null,
  }));
  return { buckets, columnOf };
}

/**
 * The `data.json` from a Vikunja data export (Settings → Export your data; unzip it first). Projects keep
 * their nesting and board columns, and tasks whose parent task is in the same project become its subtasks. Vikunja's
 * priorities (1 low ... 5 do now) are the same as ours. Its editor writes HTML, which becomes plain text.
 */
export const parseVikunja: ImportParser = (content, timeZone, skip) => {
  const data = parseJson(content);
  const list = Array.isArray(data) ? data : isObject(data) ? arr(data.projects) : [];
  const titled = list.filter(isObject).filter((p) => 'title' in p);
  const projects = titled.filter((p) => !p.is_archived && !p.archived);
  if (!projects.length) throw new BadRequestException(IMPORT_UNREADABLE);
  // An archived project is left out with its tasks.
  for (const p of titled) if (p.is_archived || p.archived) skip('archived', 1 + arr(p.tasks).length);

  assertItemCount(projects.reduce((n, p) => n + 1 + arr(p.tasks).length, 0));

  const nodes = new Map<number, ImportNode>();
  const projectParent = new Map<number, number | null>();
  for (const p of projects) {
    // A project id listed twice is taken once: nesting the same node twice would multiply the tree.
    const key = num(p.id) ?? -nodes.size - 1;
    if (nodes.has(key)) continue;
    const tasks = arr(p.tasks).filter(isObject);
    const byId = new Map<number, ImportNode>();
    const parentOf = new Map<number, number>();
    const { buckets, columnOf } = boardOf(p);
    for (const t of tasks) {
      const id = num(t.id) ?? -byId.size - 1;
      /** A task listed twice is taken once, and what it loses is counted once. */
      const once: Skip = byId.has(id) ? () => undefined : skip;
      const pct = num(t.percent_done);
      const end = parseExportDate(str(t.end_date), timeZone);
      const start = parseExportDate(str(t.start_date), timeZone);
      const ownDue = parseExportDate(str(t.due_date), timeZone);
      const due = ownDue ?? end;
      const column = columnOf.get(id);
      // A task is done when Vikunja says so, whatever its column is called.
      const started = column !== undefined && buckets[column].status === NodeStatus.IN_PROGRESS;
      const attachments = arr(t.attachments).length;
      if (attachments) once('attachments', attachments);
      if (ownDue && end && end.getTime() !== ownDue.getTime()) once('endDate');
      byId.set(id, {
        type: 'task',
        title: str(t.title),
        description: htmlToText(str(t.description)) || null,
        status: t.done === true ? NodeStatus.DONE : started ? NodeStatus.IN_PROGRESS : NodeStatus.OPEN,
        bucket: column,
        priority: num(t.priority),
        percentDone: pct === null ? null : pct <= 1 ? pct * 100 : pct,
        // Vikunja dates are timestamps with a time of day.
        start,
        due,
        startTimed: !!start,
        dueTimed: !!due,
        repeat: repeatOf(t, once),
        labels: arr(t.labels)
          .filter(isObject)
          .map((l) => ({
            title: str(l.title),
            color: str(l.hex_color) ? `#${str(l.hex_color).replace(/^#/, '')}` : null,
          })),
        comments: arr(t.comments)
          .filter(isObject)
          .map((c) => htmlToText(str(c.comment))),
        children: [],
      });
      const related = isObject(t.related_tasks) ? arr(t.related_tasks.parenttask).filter(isObject) : [];
      const parent = num(related[0]?.id);
      if (parent !== null) parentOf.set(id, parent);
    }
    const top = nestByParent(
      byId,
      (id) => parentOf.get(id),
      (parent, child) => parent.children.push(child),
    );
    projectParent.set(key, num(p.parent_project_id));
    nodes.set(key, {
      type: 'project',
      title: str(p.title),
      description: htmlToText(str(p.description)) || null,
      buckets,
      children: top,
    });
  }

  // Subprojects go before the project's own tasks, in the order of the file.
  const below = new Map<ImportNode, ImportNode[]>();
  const roots = nestByParent(
    nodes,
    (id) => projectParent.get(id),
    (parent, child) => {
      const list = below.get(parent);
      if (list) list.push(child);
      else below.set(parent, [child]);
    },
  );
  for (const [parent, subprojects] of below) parent.children = [...subprojects, ...parent.children];
  return roots.length === 1 ? roots[0] : { type: 'project', title: '', children: roots };
};
