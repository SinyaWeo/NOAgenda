import { BadRequestException } from '@nestjs/common';
import { NodeStatus, RepeatMode } from '../../node/node.entity';
import { IMPORT_UNREADABLE, type ImportNode, type ImportParser } from '../import.types';
import { arr, isObject, num, parseJson, str } from './common';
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

  const nodes = new Map<number, ImportNode>();
  for (const p of projects) {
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
    const top: ImportNode[] = [];
    for (const [id, node] of byId) {
      const parent = byId.get(parentOf.get(id) ?? -1);
      // Guard against a task listed as its own ancestor: only nest under a parent that is not below it.
      if (parent && parent !== node && !below(node, parent)) parent.children.push(node);
      else top.push(node);
    }
    nodes.set(num(p.id) ?? -nodes.size - 1, {
      type: 'project',
      title: str(p.title),
      description: str(p.description) || null,
      children: top,
    });
  }

  const roots: ImportNode[] = [];
  for (const p of projects) {
    const node = nodes.get(num(p.id) ?? -1);
    if (!node) continue;
    const parent = nodes.get(num(p.parent_project_id) ?? -1);
    if (parent && parent !== node && !below(node, parent)) parent.children.unshift(node);
    else roots.push(node);
  }
  return roots.length === 1 ? roots[0] : { type: 'project', title: '', children: roots };
};

/** Is `target` inside the subtree of `node`? */
function below(node: ImportNode, target: ImportNode): boolean {
  return node.children.some((c) => c === target || below(c, target));
}
