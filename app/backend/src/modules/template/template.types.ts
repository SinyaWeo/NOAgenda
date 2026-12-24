import type { NodeStatus, RepeatMode } from '../node/node.entity';
import type { RelationKind } from '../task-relation/task-relation.entity';

export const TEMPLATE_KINDS = ['project', 'task'] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

/** A date in a template: whole days after the anchor day, at "HH:MM" on the wall clock. */
export interface DayTime {
  day: number;
  time: string;
}

/** A Kanban column of a project in a template. */
export interface TemplateBucket {
  title: string;
  status: NodeStatus;
  limit: number | null;
}

/**
 * One project or task of a template. Dates are stored relative to the template's anchor day (the
 * earliest start or due date in it), with the time of day as "HH:MM" on the author's wall clock, so
 * creating from the template can move the whole plan to any start day.
 */
export interface TemplateNode {
  type: 'project' | 'task';
  title: string;
  description: string | null;
  priority: number | null;
  /** Project only: its Kanban columns. */
  buckets?: TemplateBucket[];
  /** Task only: index into the `buckets` of the nearest project above it in the template. */
  bucket?: number;
  start?: DayTime;
  due?: DayTime;
  /** The date has a time of day (otherwise `time` is the noon a whole day is stored at). Absent = whole day. */
  startTimed?: boolean;
  dueTimed?: boolean;
  repeatMode?: RepeatMode | null;
  repeatAfter?: number | null;
  repeatWeekdays?: string | null;
  /** The last day of the series. */
  repeatUntil?: DayTime;
  repeatCount?: number | null;
  /** A monthly series that belongs to a later day than its due date shows: 31 for one due on 28 February. */
  repeatDay?: number;
  repeatResetSubtasks?: boolean;
  /** Task only (format version 2): a checklist task, with its item titles (created unticked). */
  isChecklist?: boolean;
  checklist?: string[];
  /** `builtinKey` marks a built-in label (its `title` is then only the English fallback). */
  labels: TemplateLabel[];
  /** Imports only (`UseOptions.imported`); templates always start open with no progress or comments. */
  status?: NodeStatus;
  percentDone?: number | null;
  comments?: string[];
  /** The author's own reminders relative to the due date (fixed-date ones and other people's are not kept). */
  reminders: { daysBefore: number; atTime: string }[];
  children: TemplateNode[];
}

/** The format written now. 2 added checklists; a stored version 1 tree is still read as it is. */
export const TEMPLATE_VERSION = 2;

/** What a template stores. Nodes are referred to by their index in a pre-order walk (`walk`). */
export interface TemplateTree {
  version: 1 | typeof TEMPLATE_VERSION;
  kind: TemplateKind;
  root: TemplateNode;
  relations: { from: number; to: number; kind: RelationKind }[];
}

/** Summary row of `GET /templates`. */
export interface TemplateSummary {
  id: number | null;
  key: string | null;
  builtIn: boolean;
  kind: TemplateKind;
  name: string;
  description: string | null;
  taskCount: number;
  hasDates: boolean;
  createdAt: Date | null;
}

export const MAX_TEMPLATE_NODES = 500;
export const MAX_TEMPLATE_DEPTH = 20;
export const MAX_TEMPLATE_BYTES = 2_000_000;
export const MAX_TEMPLATES_PER_USER = 100;
/** Labels kept on one task or project of a template or import; more are dropped. */
export const MAX_LABELS_PER_NODE = 20;
/** New personal labels one template use or import may create; titles beyond that are not created. */
export const MAX_NEW_LABELS = 100;

export const TEMPLATE_TOO_LARGE = 'This is too large to save as a template';
export const TEMPLATE_LIMIT_REACHED = 'You have reached the maximum number of templates';
export const TEMPLATE_WRONG_PARENT = 'A template cannot be placed there';

export interface TemplateLabel {
  title: string;
  color: string | null;
  builtinKey?: string | null;
}
