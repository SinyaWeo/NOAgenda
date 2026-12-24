import { BadRequestException } from '@nestjs/common';
import { NodeStatus, RepeatMode } from '../../node/node.entity';
import { IMPORT_UNREADABLE, type ImportNode, type ImportParser } from '../import.types';
import { arr, assertItemCount, isObject, nestByParent, num, parseJson, str } from './common';
import { parseExportDate } from './dates';

const DAY = 86400;

function repeatOf(t: Record<string, unknown>): ImportNode['repeat'] {
  const after = num(t.repeat_after) ?? 0;
  const mode = num(t.repeat_mode) ?? 0;
  if (mode === 1) return { mode: RepeatMode.MONTHLY, after: 1 };
  if (after < DAY || after % DAY !== 0) return null;
  return { mode: mode === 2 ? RepeatMode.FROM_CURRENT_DATE : RepeatMode.DEFAULT, after: after / DAY };
}

/**
 * The `data.json` from a Vikunja data export (Settings → Export your data; unzip it first). Projects keep
 * their nesting, and tasks whose parent task is in the same project become its subtasks. Vikunja's
 * priorities (1 low ... 5 do now) are the same as ours.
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
    for (const t of tasks) {
      const id = num(t.id) ?? -1;
      const pct = num(t.percent_done);
      const end = parseExportDate(str(t.end_date), timeZone);
      const start = parseExportDate(str(t.start_date), timeZone);
      const due = parseExportDate(str(t.due_date), timeZone) ?? end;
      byId.set(id, {
        type: 'task',
        title: str(t.title),
        description: str(t.description) || null,
        status: t.done === true ? NodeStatus.DONE : NodeStatus.OPEN,
        priority: num(t.priority),
        percentDone: pct === null ? null : pct <= 1 ? pct * 100 : pct,
        // Vikunja dates are timestamps with a time of day.
        start,
        due,
        startTimed: !!start,
        dueTimed: !!due,
        repeat: repeatOf(t),
        labels: arr(t.labels)
          .filter(isObject)
          .map((l) => ({
            title: str(l.title),
            color: str(l.hex_color) ? `#${str(l.hex_color).replace(/^#/, '')}` : null,
          })),
        comments: arr(t.comments)
          .filter(isObject)
          .map((c) => str(c.comment)),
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
      description: str(p.description) || null,
      children: top,
    });
  }

  // Subprojects go before the project's own tasks.
  const roots = nestByParent(
    nodes,
    (id) => projectParent.get(id),
    (parent, child) => parent.children.unshift(child),
  );
  return roots.length === 1 ? roots[0] : { type: 'project', title: '', children: roots };
};
