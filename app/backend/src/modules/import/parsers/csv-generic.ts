import { BadRequestException } from '@nestjs/common';
import { NodeStatus } from '../../node/node.entity';
import { csvRecords, normalizeKey } from '../csv';
import { IMPORT_UNREADABLE, type ImportNode, type ImportParser } from '../import.types';
import { statusFromName } from './common';
import { exportHasTime, isAmbiguousDate, parseExportDate, slashOrder } from './dates';

/** Accepted column names (normalized: lower case, no diacritics), English and Czech. */
const COLUMNS = {
  title: ['title', 'name', 'task', 'task name', 'summary', 'content', 'nazev', 'ukol', 'jmeno'],
  description: ['description', 'notes', 'note', 'details', 'popis', 'poznamka', 'poznamky'],
  due: ['due', 'due date', 'deadline', 'end', 'end date', 'termin', 'datum', 'konec'],
  start: ['start', 'start date', 'begin', 'zacatek', 'od'],
  priority: ['priority', 'priorita'],
  status: ['status', 'state', 'done', 'completed', 'stav', 'hotovo'],
  labels: ['labels', 'label', 'tags', 'tag', 'stitky', 'stitek'],
  column: ['column', 'list', 'section', 'bucket', 'stage', 'sloupec', 'seznam', 'sekce'],
} as const;

const PRIORITY_WORDS: Record<string, number> = {
  low: 1,
  nizka: 1,
  medium: 2,
  normal: 2,
  stredni: 2,
  high: 3,
  vysoka: 3,
  urgent: 4,
  urgentni: 4,
  'do now': 5,
  ihned: 5,
};

/** Does a CSV header (normalized keys) have a column this importer reads titles from? */
export function hasTitleColumn(keys: string[]): boolean {
  return COLUMNS.title.some((k) => keys.includes(k));
}

function pick(row: Record<string, string>, names: readonly string[]): string {
  for (const n of names) if (row[n]) return row[n];
  return '';
}

function statusOf(value: string): NodeStatus {
  const v = normalizeKey(value);
  if (['yes', 'true', '1', 'x', 'ano', 'y'].includes(v)) return NodeStatus.DONE;
  return statusFromName(v);
}

/**
 * Any spreadsheet saved as CSV with a header row: one task per row. Recognized columns (English or Czech,
 * any order): title, description, due, start, priority (1-5 or low/medium/high/urgent), status
 * (open / in progress / done, or yes/no), labels (separated by , ; or |) and a board column. Without a status the
 * task gets the one its column stands for. Whether 05/12/2027 is May or December is read from the whole file; when
 * nothing in it tells, the month comes first and that is reported.
 */
export const parseGenericCsv: ImportParser = (content, timeZone, skip) => {
  const rows = csvRecords(content);
  if (!rows.length || !COLUMNS.title.some((k) => k in rows[0])) throw new BadRequestException(IMPORT_UNREADABLE);

  const root: ImportNode = { type: 'project', title: '', buckets: [], children: [] };
  const columns = new Map<string, number>();
  const order = slashOrder(rows.flatMap((r) => [pick(r, COLUMNS.due), pick(r, COLUMNS.start)]));
  for (const r of rows) {
    const title = pick(r, COLUMNS.title);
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
    const p = pick(r, COLUMNS.priority);
    const priority = /^\d$/.test(p) ? Number(p) : (PRIORITY_WORDS[normalizeKey(p)] ?? null);
    const column = pick(r, COLUMNS.column);
    const written = pick(r, COLUMNS.status);
    const status = written ? statusOf(written) : statusFromName(column);
    const task: ImportNode = {
      type: 'task',
      title,
      description: pick(r, COLUMNS.description) || null,
      due: date(pick(r, COLUMNS.due)),
      start: date(pick(r, COLUMNS.start)),
      dueTimed: exportHasTime(pick(r, COLUMNS.due)),
      startTimed: exportHasTime(pick(r, COLUMNS.start)),
      priority,
      status,
      labels: pick(r, COLUMNS.labels)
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
