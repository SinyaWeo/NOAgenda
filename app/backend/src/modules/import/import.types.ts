import type { NodeStatus, RepeatMode } from '../node/node.entity';
import type { TemplateBucket } from '../template/template.types';

export const IMPORT_SOURCES = ['trello', 'todoist', 'vikunja', 'csv'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

/** Largest upload accepted (bytes). */
export const MAX_IMPORT_FILE = 10 * 1024 * 1024;
/** Most projects and tasks one import may create. */
export const MAX_IMPORT_NODES = 3000;
export const MAX_COMMENTS_PER_NODE = 200;
/** Most board columns one project keeps from a file; cards of further ones go to the default column. */
export const MAX_IMPORT_BUCKETS = 200;
/**
 * Most objects and lists a JSON export may hold. Memory depends on their number, not on the file size: 10 MB of `{}`
 * takes hundreds of megabytes. A real export has far fewer (tens of bytes of text for each).
 */
export const MAX_JSON_VALUES = 500_000;
/** Rows and columns read from a CSV: more rows are refused, more columns ignored. Every row costs every column. */
export const MAX_CSV_ROWS = 20_000;
export const MAX_CSV_COLUMNS = 100;

export const IMPORT_UNREADABLE = 'The file is not a supported export';
export const IMPORT_TOO_LARGE = 'The file has too many items to import';
export const IMPORT_EMPTY = 'The file has nothing to import';
export const IMPORT_WRONG_PARENT = 'An import can only be placed in a project';

/**
 * What a parser produces: a project tree with absolute dates, before any limit is applied.
 * `toTemplateTree` cleans it up and turns it into a template tree that `TemplateService.instantiate` creates.
 */
export interface ImportNode {
  type: 'project' | 'task';
  title: string;
  description?: string | null;
  priority?: number | null;
  status?: NodeStatus;
  percentDone?: number | null;
  start?: Date | null;
  due?: Date | null;
  /** The source gave a real time of day (otherwise the date is a whole day, stored as its noon). */
  startTimed?: boolean;
  dueTimed?: boolean;
  repeat?: { mode: RepeatMode; after: number; weekdays?: string | null } | null;
  labels?: { title: string; color?: string | null }[];
  /** Project only: its board columns, in order (missing statuses are added). */
  buckets?: TemplateBucket[];
  /** Task only: index into the `buckets` of the nearest project above. */
  bucket?: number;
  comments?: string[];
  children: ImportNode[];
}

/** Why something in the file was not imported, or not exactly as it was. */
export const SKIP_REASONS = [
  'archived',
  'untitled',
  'invalidDate',
  'unknownRow',
  /** Files attached to the items. */
  'attachments',
  /** Titles, descriptions and comments cut to the longest this app keeps. */
  'shortened',
  /** Labels or comments of one item over the limit. */
  'overLimit',
  /** A start date after the due date. */
  'startAfterDue',
  /** The item's status is not the one its board column stands for: it shows in the first column of its status. */
  'column',
  /** Kept, but may be read wrongly: "05/12/2027", when nothing in the file says whether days or months come first. */
  'ambiguousDate',
  /** Labels not created: one import adds only so many new ones to the user's list. */
  'newLabels',
  /** Repeats counted in hours, or in days and hours: a task repeats by whole days here. */
  'repeat',
  /** An end date next to a different due date: a task has only the one. */
  'endDate',
  /** A priority written in a word (or number) that is none of ours: the task has none. */
  'priority',
  /** Two columns for one field ("Task" and "Name"), both filled in: only the first one counts. */
  'secondColumn',
  /** Columns with something in them that this app has no field for. */
  'unknownColumn',
  /** Cells in a row past the last column that has a heading. */
  'extraCells',
  /** A "completed" value that is neither yes, no nor a date: ignored. */
  'done',
  /** A "completed" day that is still to come: the task is not done. */
  'doneLater',
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];
/** Count `count` items (default 1) left out for `reason`. */
export type Skip = (reason: SkipReason, count?: number) => void;

/**
 * Parsers get the decoded file, the user's zone (for dates written without one), and `skip` to report what
 * they leave out or change (`SKIP_REASONS`): nothing may be lost without a word.
 */
export type ImportParser = (content: string, timeZone: string, skip: Skip) => ImportNode;
