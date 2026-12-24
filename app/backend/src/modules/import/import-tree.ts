import { BadRequestException } from '@nestjs/common';
import { NodeStatus } from '../node/node.entity';
import { BUCKET_STATUSES } from '../node/node.service';
import { dayDiff, type Zoned } from '../../common/zoned-time';
import { dayOf, toWholeDay } from '../../common/whole-day';
import {
  MAX_LABELS_PER_NODE,
  MAX_TEMPLATE_DEPTH,
  TEMPLATE_VERSION,
  type TemplateBucket,
  type TemplateNode,
  type TemplateTree,
} from '../template/template.types';
import {
  IMPORT_EMPTY,
  IMPORT_TOO_LARGE,
  MAX_COMMENTS_PER_NODE,
  MAX_IMPORT_BUCKETS,
  MAX_IMPORT_NODES,
  type ImportNode,
  type Skip,
} from './import.types';

const MAX_TITLE = 255;
const MAX_TEXT = 20000;
const MAX_LABEL = 100;
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const pad = (n: number) => String(n).padStart(2, '0');

type Day = Pick<Zoned, 'year' | 'month' | 'day'>;

const text = (s: string | null | undefined, max: number): string | null => {
  const t = (s ?? '').trim();
  return t ? t.slice(0, max) : null;
};
const columnLimit = (n: number | null): number | null =>
  n !== null && Number.isInteger(n) && n > 0 && n <= 100000 ? n : null;
const validDate = (d: Date | null | undefined): Date | null => (d && !Number.isNaN(d.getTime()) ? d : null);

/** The wall clock of a parsed date; without a time only its day counts. */
const read = (d: Date, timed: boolean | undefined, timeZone: string): Zoned =>
  dayOf(timed ? d : toWholeDay(d, timeZone), timed, timeZone);

export interface ImportPlan {
  tree: TemplateTree;
  /** "YYYY-MM-DD" in the user's zone: the earliest date, so `instantiate` puts every date back where it was. */
  startDate: string | undefined;
  projects: number;
  tasks: number;
}

/**
 * Clean up a parsed import and turn it into a template tree: texts trimmed to the API's limits,
 * priorities and progress clamped, labels deduplicated, columns completed with `defaultTitle` for any
 * status they lack, and a column placement dropped when its status does not match the task's.
 * Dates become day offsets from the earliest one, on the user's wall clock. `skip` is told what did not fit.
 */
export function toTemplateTree(
  root: ImportNode,
  timeZone: string,
  defaultTitle: (status: NodeStatus) => string,
  skip: Skip = () => undefined,
): ImportPlan {
  /** A text cut to `max`, reported when something was lost. */
  const fit = (s: string | null | undefined, max: number): string | null => {
    if ((s ?? '').trim().length > max) skip('shortened');
    return text(s, max);
  };
  let count = 0;
  let projects = 0;
  let tasks = 0;
  let anchor: Day | null = null;
  const visit = (n: ImportNode, depth: number) => {
    if (depth > MAX_TEMPLATE_DEPTH || ++count > MAX_IMPORT_NODES) throw new BadRequestException(IMPORT_TOO_LARGE);
    if (n.type === 'project') projects++;
    else tasks++;
    for (const [d, timed] of [
      [n.start, n.startTimed],
      [n.due, n.dueTimed],
    ] as const) {
      const v = validDate(d);
      if (!v) continue;
      const z = read(v, timed, timeZone);
      if (!anchor || dayDiff(anchor, z) < 0) anchor = z;
    }
    for (const c of n.children) visit(c, depth + 1);
  };
  visit(root, 0);
  if (!tasks && projects <= 1) throw new BadRequestException(IMPORT_EMPTY);

  const rel = (d: Date | null | undefined, timed: boolean | undefined) => {
    const v = validDate(d);
    if (!v || !anchor) return undefined;
    const z = read(v, timed, timeZone);
    return { day: dayDiff(anchor, z), time: `${pad(z.hour)}:${pad(z.minute)}` };
  };

  const convert = (n: ImportNode, columns: TemplateBucket[] | null): TemplateNode => {
    const isProject = n.type === 'project';
    const status = isProject ? undefined : (n.status ?? NodeStatus.OPEN);
    const out: TemplateNode = {
      type: n.type,
      title: fit(n.title, MAX_TITLE) ?? '—',
      description: fit(n.description, MAX_TEXT),
      priority: Number.isInteger(n.priority) && (n.priority as number) >= 1 ? Math.min(n.priority as number, 5) : null,
      labels: [],
      reminders: [],
      children: [],
    };
    const seen = new Set<string>();
    for (const l of n.labels ?? []) {
      const title = text(l.title, MAX_LABEL);
      if (!title || seen.has(title.toLowerCase())) continue;
      if (out.labels.length >= MAX_LABELS_PER_NODE) {
        skip('overLimit');
        break;
      }
      seen.add(title.toLowerCase());
      out.labels.push({ title, color: l.color && HEX.test(l.color) ? l.color : null });
    }
    const written = (n.comments ?? []).filter((c) => c.trim());
    if (written.length > MAX_COMMENTS_PER_NODE) skip('overLimit', written.length - MAX_COMMENTS_PER_NODE);
    const comments = written.slice(0, MAX_COMMENTS_PER_NODE).map((c) => fit(c, MAX_TEXT) as string);
    if (comments.length) out.comments = comments;

    let below = columns;
    if (isProject) {
      const given = (n.buckets ?? [])
        .slice(0, MAX_IMPORT_BUCKETS)
        .map((b) => ({
          title: text(b.title, MAX_TITLE) ?? defaultTitle(b.status),
          status: b.status,
          limit: columnLimit(b.limit),
        }))
        .filter((b) => BUCKET_STATUSES.includes(b.status as (typeof BUCKET_STATUSES)[number]));
      if (given.length) {
        for (const s of BUCKET_STATUSES)
          if (!given.some((b) => b.status === s)) given.push({ title: defaultTitle(s), status: s, limit: null });
        out.buckets = given;
        below = given;
      } else below = null;
    } else {
      out.status = status;
      if (n.percentDone != null && Number.isFinite(n.percentDone))
        out.percentDone = Math.max(0, Math.min(100, Math.round(n.percentDone)));
      if (n.bucket !== undefined) {
        if (columns?.[n.bucket]?.status === status) out.bucket = n.bucket;
        else skip('column');
      }
      if (n.repeat && Number.isInteger(n.repeat.after) && n.repeat.after >= 1 && n.repeat.after <= 100000) {
        out.repeatMode = n.repeat.mode;
        out.repeatAfter = n.repeat.after;
        out.repeatWeekdays = n.repeat.weekdays ?? null;
      }
    }

    let start = rel(n.start, n.startTimed);
    const due = rel(n.due, n.dueTimed);
    if (
      start &&
      due &&
      (start.day > due.day || (start.day === due.day && n.startTimed && n.dueTimed && start.time > due.time))
    ) {
      start = undefined;
      skip('startAfterDue');
    }
    if (start) out.start = start;
    if (due) out.due = due;
    if (start && n.startTimed) out.startTimed = true;
    if (due && n.dueTimed) out.dueTimed = true;

    out.children = n.children.map((c) => convert(c, below));
    return out;
  };

  const tree: TemplateTree = { version: TEMPLATE_VERSION, kind: 'project', root: convert(root, null), relations: [] };
  const a = anchor as Day | null;
  return {
    tree,
    startDate: a ? `${a.year}-${pad(a.month)}-${pad(a.day)}` : undefined,
    projects,
    tasks,
  };
}
