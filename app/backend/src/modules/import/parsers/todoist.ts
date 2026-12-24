import { BadRequestException } from '@nestjs/common';
import { NodeStatus, RepeatMode } from '../../node/node.entity';
import { csvRecords } from '../csv';
import { IMPORT_UNREADABLE, type ImportNode, type ImportParser } from '../import.types';
import { exportHasTime, parseExportDate } from './dates';

/** The file's PRIORITY (1 = p1, the most urgent, 4 = p4, none; the other way round than in Todoist's API) to ours. */
const PRIORITY: Record<string, number | null> = { '1': 4, '2': 3, '3': 2, '4': null };
const LABEL = /(^|\s)@([\p{L}\p{N}_-]+)/gu;
const UNITS: Record<string, 'day' | 'week' | 'month' | 'year'> = {
  day: 'day',
  days: 'day',
  week: 'week',
  weeks: 'week',
  month: 'month',
  months: 'month',
  year: 'year',
  years: 'year',
};

/** The plain repeats Todoist writes in DATE ("every day", "every 2 weeks", "weekly"); null for anything else. */
function repeatOf(date: string): ImportNode['repeat'] {
  const d = date.trim().toLowerCase();
  const word = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[d] as keyof typeof UNITS | undefined;
  const m = /^every\s+(?:(\d{1,3})\s+)?(day|days|week|weeks|month|months|year|years)$/.exec(d);
  const unit = word ? UNITS[word] : m ? UNITS[m[2]] : undefined;
  if (!unit) return null;
  const n = m?.[1] ? Number(m[1]) : 1;
  if (unit === 'day') return { mode: RepeatMode.DEFAULT, after: n };
  if (unit === 'week') return { mode: RepeatMode.WEEKLY, after: n };
  return { mode: RepeatMode.MONTHLY, after: unit === 'year' ? 12 * n : n };
}

/**
 * A Todoist project exported as CSV (project menu → Export as a template). Sections become board
 * columns, INDENT gives the subtask nesting, `@label` words in a task become labels, and notes become
 * comments of the task above them. A date Todoist wrote in words that is not a plain repeat is kept in
 * the description, since it cannot be read reliably; so is a DEADLINE next to a date (alone it is the due date).
 */
export const parseTodoist: ImportParser = (content, timeZone, skip) => {
  const rows = csvRecords(content);
  if (!rows.length || !('type' in rows[0]) || !('content' in rows[0])) throw new BadRequestException(IMPORT_UNREADABLE);

  const root: ImportNode = { type: 'project', title: '', buckets: [], children: [] };
  const stack: ImportNode[] = [];
  let section: number | undefined;
  let last: ImportNode | null = null;

  for (const r of rows) {
    const type = r.type.toLowerCase();
    if (type === 'section') {
      root.buckets?.push({ title: r.content, status: NodeStatus.OPEN, limit: null });
      section = (root.buckets?.length ?? 1) - 1;
      stack.length = 0;
      continue;
    }
    if (type === 'note') {
      ((last ?? root).comments ??= []).push(r.content);
      continue;
    }
    // How Todoist shows the project ("view_style=board"): nothing to import.
    if (type === 'meta') continue;
    if (type !== 'task') {
      if (type || r.content) skip('unknownRow');
      continue;
    }

    const labels = [...r.content.matchAll(LABEL)].map((m) => ({ title: m[2] }));
    const title = r.content.replace(LABEL, ' ').replace(/\s+/g, ' ').trim();
    if (!title) {
      skip('untitled');
      continue;
    }
    const written = parseExportDate(r.date, timeZone);
    const repeat = written ? null : repeatOf(r.date ?? '');
    const deadline = r.date ? null : parseExportDate(r.deadline, timeZone);
    const due = written ?? deadline;
    const extra = [
      r.date && !written && !repeat ? `Todoist: ${r.date}` : '',
      r.deadline && !deadline ? `Todoist deadline: ${r.deadline}` : '',
    ];
    const task: ImportNode = {
      type: 'task',
      title,
      description: [r.description, ...extra].filter(Boolean).join('\n\n') || null,
      priority: PRIORITY[r.priority] ?? null,
      due,
      dueTimed: !!due && exportHasTime(written ? r.date : r.deadline),
      repeat,
      labels,
      children: [],
    };
    const indent = Math.max(1, Math.min(Number(r.indent) || 1, stack.length + 1));
    stack.length = indent - 1;
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(task);
    else {
      if (section !== undefined) task.bucket = section;
      root.children.push(task);
    }
    stack.push(task);
    last = task;
  }
  return root;
};
