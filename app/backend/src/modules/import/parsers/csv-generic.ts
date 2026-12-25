import { BadRequestException } from '@nestjs/common';
import { NodeStatus } from '../../node/node.entity';
import { normalizeKey, parseCsv } from '../csv';
import { IMPORT_UNREADABLE, type ImportNode, type ImportParser } from '../import.types';
import { statusFromName } from './common';
import { exportHasTime, isAmbiguousDate, parseExportDate, slashOrder } from './dates';

/** Accepted column names (normalized: lower case, no diacritics), English and Czech. */
const COLUMNS = {
  title: ['title', 'task name', 'task', 'summary', 'name', 'content', 'nazev', 'ukol', 'jmeno'],
  description: ['description', 'notes', 'note', 'details', 'popis', 'poznamka', 'poznamky'],
  due: ['due', 'due date', 'deadline', 'end', 'end date', 'termin', 'datum', 'konec'],
  start: ['start', 'start date', 'begin', 'zacatek', 'od'],
  priority: ['priority', 'priorita'],
  status: ['status', 'state', 'stav'],
  /** Ticked or not, or the day it was completed. */
  done: ['done', 'completed', 'hotovo', 'dokonceno'],
  labels: ['labels', 'label', 'tags', 'tag', 'stitky', 'stitek'],
  column: ['column', 'list', 'section', 'bucket', 'stage', 'sloupec', 'seznam', 'sekce'],
} as const;

const PRIORITY_WORDS: Record<string, number> = {
  lowest: 1,
  low: 1,
  nizka: 1,
  medium: 2,
  normal: 2,
  stredni: 2,
  high: 3,
  vysoka: 3,
  highest: 4,
  critical: 4,
  kriticka: 4,
  nalehava: 4,
  urgent: 4,
  urgentni: 4,
  'do now': 5,
  ihned: 5,
};

/** Does a CSV header (normalized keys) have a column this importer reads titles from? */
export function hasTitleColumn(keys: string[]): boolean {
  return COLUMNS.title.some((k) => keys.includes(k));
}

/** How a spreadsheet says "no priority". */
const NO_PRIORITY = ['', '0', '-', 'none', 'no', 'no priority', 'zadna', 'bez priority'];

type Field = keyof typeof COLUMNS;

/** Which columns of the file belong to which field, in the order of COLUMNS, and those that belong to none. */
function columnsOf(header: string[]): { fields: Record<Field, number[]>; unknown: number[] } {
  const keys = header.map(normalizeKey);
  const taken = new Set<number>();
  const fields = Object.fromEntries(
    (Object.keys(COLUMNS) as Field[]).map((field) => {
      const at = COLUMNS[field].flatMap((name) => keys.flatMap((k, i) => (k === name ? [i] : [])));
      at.forEach((i) => taken.add(i));
      return [field, at];
    }),
  ) as Record<Field, number[]>;
  return { fields, unknown: keys.flatMap((_, i) => (taken.has(i) ? [] : [i])) };
}

function statusOf(value: string): NodeStatus {
  const v = normalizeKey(value);
  if (['yes', 'true', '1', 'x', '✓', '✔', 'ano', 'y'].includes(v)) return NodeStatus.DONE;
  return statusFromName(v);
}

/** A "Completed" column often holds the day it was completed. */
const isDay = (value: string) => /\d{1,4}\s?[./-]\s?\d{1,2}|\b(?:19|20)\d\d\b/.test(value);

/** 1-5 or a word; null for none, undefined for one we do not know. */
function priorityOf(value: string): number | null | undefined {
  const v = normalizeKey(value);
  if (NO_PRIORITY.includes(v)) return null;
  return /^[1-5]$/.test(v) ? Number(v) : Object.hasOwn(PRIORITY_WORDS, v) ? PRIORITY_WORDS[v] : undefined;
}

/**
 * Any spreadsheet saved as CSV with a header row: one task per row. Recognized columns (English or Czech,
 * any order): title, description, due, start, priority (1-5 or low/medium/high/urgent), status
 * (open / in progress / done, or yes/no), done (yes/no or a date), labels (separated by , ; or |) and a board column. Without a status the
 * task gets the one its column stands for. Whether 05/12/2027 is May or December is read from the whole file; when
 * nothing in it tells, the month comes first and that is reported. Two columns for the description or labels are
 * joined; of two for anything else the first filled one counts.
 */
export const parseGenericCsv: ImportParser = (content, timeZone, skip) => {
  const [header = [], ...rows] = parseCsv(content);
  const { fields, unknown } = columnsOf(header);
  if (!rows.length || !fields.title.length) throw new BadRequestException(IMPORT_UNREADABLE);
  /** What the row has for a field: every different text of its columns. */
  const all = (row: string[], field: Field) => [
    ...new Set(fields[field].map((i) => (row[i] ?? '').trim()).filter(Boolean)),
  ];
  const first = (row: string[], field: Field) => all(row, field)[0] ?? '';
  const pick = (row: string[], field: Field) => {
    const values = all(row, field);
    if (values.length > 1) skip('secondColumn', values.length - 1);
    return values[0] ?? '';
  };
  const lost = unknown.filter((i) => rows.some((r) => r[i]?.trim())).length;
  if (lost) skip('unknownColumn', lost);

  const root: ImportNode = { type: 'project', title: '', buckets: [], children: [] };
  const columns = new Map<string, number>();
  const order = slashOrder(rows.flatMap((r) => [first(r, 'due'), first(r, 'start')]));
  for (const r of rows) {
    const title = pick(r, 'title');
    if (!title) {
      skip('untitled');
      continue;
    }
    /** A date, or null; one that is there but unreadable is reported (the task is kept without it). */
    const date = (value: string) => {
      const d = parseExportDate(value, timeZone, order === 'day');
      if (!d && value) skip('invalidDate');
      if (d && order === null && isAmbiguousDate(value)) skip('ambiguousDate');
      return d;
    };
    const priority = priorityOf(pick(r, 'priority'));
    if (priority === undefined) skip('priority');
    const due = pick(r, 'due');
    const start = pick(r, 'start');
    const column = pick(r, 'column');
    const written = pick(r, 'status') || first(r, 'done');
    const done = all(r, 'done').some((v) => statusOf(v) === NodeStatus.DONE || isDay(v));
    const status = done ? NodeStatus.DONE : written ? statusOf(written) : statusFromName(column);
    const task: ImportNode = {
      type: 'task',
      title,
      description: all(r, 'description').join('\n\n') || null,
      due: date(due),
      start: date(start),
      dueTimed: exportHasTime(due),
      startTimed: exportHasTime(start),
      priority: priority ?? null,
      status,
      labels: all(r, 'labels')
        .join(',')
        .split(/[,;|]/)
        .map((l) => ({ title: l.trim() }))
        .filter((l) => l.title),
      children: [],
    };
    if (column) {
      if (!columns.has(column)) {
        root.buckets?.push({ title: column, status: statusFromName(column), limit: null });
        columns.set(column, columns.size);
      }
      task.bucket = columns.get(column);
    }
    root.children.push(task);
  }
  return root;
};
