import { BadRequestException } from '@nestjs/common';
import { NodeStatus } from '../../node/node.entity';
import { normalizeKey, parseCsv } from '../csv';
import { IMPORT_UNREADABLE, type ImportNode, type ImportParser } from '../import.types';
import { statusFromName } from './common';
import { clockAsUtc, dayOf } from '../../../common/whole-day';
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

/** Says that a task is not done: "no", "0", "Not yet", "No (planned for 2027)", or Vikunja's "no date". */
const NOT_DONE =
  /^(?:-|0+(?:[.,]0+)?\s?%?|(?:no|n|ne|false|not|never|none|open|todo|to do|neni|nebylo)\b.*|0001-01-01.*)$/;
/** Days the way other tools write them: "2026/12/05", "December 5, 2026 9:30 AM", "5 Dec 2026", "2026-12-05 14:00:00+01:00". */
const OTHER_DAY =
  /^(?:\d{4}\/\d{1,2}\/\d{1,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2},? \d{4}|\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{4}|\d{4}-\d{2}-\d{2} \d{2}:\d{2})/i;

/**
 * What a "Completed" column says: ticked or not, or the day it was completed. A day to come is a plan ('future'), and
 * anything else, "3/10" for one, is not understood ('unknown'): neither makes a task done.
 */
function doneFrom(value: string, timeZone: string, order: 'day' | 'month' | null) {
  const status = statusOf(value);
  if (status === NodeStatus.DONE || /^100\s?%$/.test(value)) return 'yes';
  if (status === NodeStatus.IN_PROGRESS || NOT_DONE.test(normalizeKey(value)) || NOT_DONE.test(value)) return 'no';
  const other = OTHER_DAY.test(value) ? new Date(value) : null;
  // When the file does not tell whether days or months come first, one reading in the past is enough.
  const days = [
    order !== 'day' && parseExportDate(value, timeZone),
    order !== 'month' && parseExportDate(value, timeZone, true),
  ]
    .filter((d) => !!d)
    .map((date) => ({ date, timed: exportHasTime(value) }));
  if (!days.length && other && !Number.isNaN(other.getTime())) days.push({ date: other, timed: true });
  if (!days.length) return 'unknown';
  const now = new Date();
  const past = days.some(({ date, timed }) =>
    timed ? date <= now : dayStart(date) <= clockAsUtc(now, timeZone).getTime(),
  );
  return past ? 'yes' : 'future';
}

/** Midnight UTC of a whole day. */
function dayStart(date: Date): number {
  const { year, month, day } = dayOf(date, false, 'UTC');
  return Date.UTC(year, month - 1, day);
}

/** 1-5 or a word; null for none, undefined for one we do not know. */
function priorityOf(value: string): number | null | undefined {
  const v = normalizeKey(value);
  if (NO_PRIORITY.includes(v)) return null;
  return /^[1-5]$/.test(v) ? Number(v) : Object.hasOwn(PRIORITY_WORDS, v) ? PRIORITY_WORDS[v] : undefined;
}

/**
 * Any spreadsheet saved as CSV with a header row: one task per row. Recognized columns (English or Czech,
 * any order): title, description, due, start, priority (1-5 or low/medium/high/urgent), status
 * (open / in progress / done, or yes/no), done (yes/no or the day it was done), labels (separated by , ; or |) and a board column. Without a status the
 * task gets the one its column stands for. Whether 05/12/2027 is May or December is read from the whole file; when
 * nothing in it tells, the month comes first and that is reported. Two columns for the description or labels are
 * joined; of two for anything else the first filled one counts, except for the title: that comes from one column for
 * the whole file, or a row without a task would be named after the person in "Name".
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
  // Cells past the header: mostly a text with commas that was not put in quotes.
  const extra = rows.reduce((n, r) => n + r.slice(header.length).filter((v) => v.trim()).length, 0);
  if (extra) skip('extraCells', extra);
  const titleAt = fields.title.find((i) => rows.some((r) => r[i]?.trim())) ?? fields.title[0];

  const root: ImportNode = { type: 'project', title: '', buckets: [], children: [] };
  const columns = new Map<string, number>();
  const order = slashOrder(rows.flatMap((r) => [first(r, 'due'), first(r, 'start'), first(r, 'done')]));
  for (const r of rows) {
    const title = (r[titleAt] ?? '').trim();
    if (!title) {
      skip('untitled');
      continue;
    }
    const otherTitles = all(r, 'title').filter((v) => v !== title).length;
    if (otherTitles) skip('secondColumn', otherTitles);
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
    const ticks = all(r, 'done').map((value) => ({ value, says: doneFrom(value, timeZone, order) }));
    for (const { says } of ticks)
      if (says === 'future' || says === 'unknown') skip(says === 'future' ? 'doneLater' : 'done');
    // What was not understood says nothing; "no" and a day to come do.
    const written = pick(r, 'status') || ticks.find(({ says }) => says !== 'unknown')?.value;
    const done = ticks.some(({ says }) => says === 'yes');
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
