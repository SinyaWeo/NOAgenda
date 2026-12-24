import { BadRequestException } from '@nestjs/common';
import { NodeStatus, NodeType, type Node } from '../node/node.entity';
import type { RelationKind } from '../task-relation/task-relation.entity';
import { isSaneYear } from '../../common/is-sane-date';
import { addDaysZoned, dayDiff, fromZoned, type Zoned } from '../../common/zoned-time';
import { dateZone, dayOf } from '../../common/whole-day';
import { monthEndAnchor, monthlyDay } from '../node/node-recurrence';
import {
  MAX_TEMPLATE_BYTES,
  MAX_TEMPLATE_DEPTH,
  MAX_TEMPLATE_NODES,
  TEMPLATE_TOO_LARGE,
  TEMPLATE_VERSION,
  type DayTime,
  type TemplateBucket,
  type TemplateLabel,
  type TemplateNode,
  type TemplateTree,
} from './template.types';

/** A live node with its children loaded (ideas already left out). */
export type SourceNode = Node & { children?: SourceNode[] };

export interface SnapshotInput {
  root: SourceNode;
  labels: Map<number, TemplateLabel[]>;
  reminders: Map<number, { daysBefore: number; atTime: string }[]>;
  /** Item titles of the checklist tasks, in order. */
  checklists: Map<number, string[]>;
  relations: { nodeId: number; relatedId: number; kind: RelationKind }[];
  /** Each project's buckets in board order. */
  buckets: Map<number, (TemplateBucket & { id: number })[]>;
  /** The author's time zone: dates are read as calendar days and times of day there. */
  timeZone: string;
}

type Day = Pick<Zoned, 'year' | 'month' | 'day'>;

const pad = (n: number) => String(n).padStart(2, '0');

/** The live nodes a template keeps: the root and its descendants, without archived ones below the root. */
function included(root: SourceNode): SourceNode[] {
  const out: SourceNode[] = [];
  const visit = (n: SourceNode, depth: number) => {
    if (depth > MAX_TEMPLATE_DEPTH) throw new BadRequestException(TEMPLATE_TOO_LARGE);
    out.push(n);
    if (out.length > MAX_TEMPLATE_NODES) throw new BadRequestException(TEMPLATE_TOO_LARGE);
    for (const c of n.children ?? []) if (c.type !== NodeType.IDEA && !c.isArchived) visit(c, depth + 1);
  };
  visit(root, 0);
  return out;
}

function childrenOf(n: SourceNode): SourceNode[] {
  return (n.children ?? []).filter((c) => c.type !== NodeType.IDEA && !c.isArchived);
}

/**
 * Turn a live subtree into a template. Status, progress, assignees, comments and attachments are not
 * kept; dates become offsets from the earliest date in the subtree.
 */
export function buildTree(input: SnapshotInput): TemplateTree {
  const { root, timeZone } = input;
  const nodes = included(root);
  const index = new Map(nodes.map((n, i) => [n.id, i]));

  let anchor: Day | null = null;
  for (const n of nodes) {
    for (const [d, timed] of [
      [n.startDate, n.startHasTime],
      [n.dueDate, n.dueHasTime],
    ] as const) {
      if (!d) continue;
      const z = dayOf(new Date(d), timed, timeZone);
      if (!anchor || dayDiff(anchor, z) < 0) anchor = z;
    }
  }
  const rel = (d: Date | null | undefined, timed: boolean): DayTime | undefined => {
    if (!d || !anchor) return undefined;
    const z = dayOf(new Date(d), timed, timeZone);
    return { day: dayDiff(anchor, z), time: `${pad(z.hour)}:${pad(z.minute)}` };
  };

  /** `columns`: bucket id -> its index and status, for the nearest project above. */
  const convert = (n: SourceNode, columns: Map<number, { index: number; status: NodeStatus }> | null): TemplateNode => {
    const isProject = n.type === NodeType.PROJECT;
    const out: TemplateNode = {
      type: isProject ? 'project' : 'task',
      title: (isProject ? n.name : n.title) ?? '',
      description: n.description ?? null,
      priority: n.priority ?? null,
      labels: input.labels.get(n.id) ?? [],
      reminders: input.reminders.get(n.id) ?? [],
      children: [],
    };
    let below = columns;
    if (isProject) {
      const buckets = input.buckets.get(n.id) ?? [];
      out.buckets = buckets.map(({ title, status, limit }) => ({ title, status, limit: limit ?? null }));
      below = new Map(buckets.map((b, index) => [b.id, { index, status: b.status }]));
    } else if (n.bucketId != null) {
      const column = columns?.get(n.bucketId);
      // Everything starts open, so only a placement in an open column is kept (e.g. "Backlog" vs "This week").
      if (column && column.status === NodeStatus.OPEN) out.bucket = column.index;
    }
    const start = rel(n.startDate, n.startHasTime);
    const due = rel(n.dueDate, n.dueHasTime);
    if (start) out.start = start;
    if (due) out.due = due;
    if (start && n.startHasTime) out.startTimed = true;
    if (due && n.dueHasTime) out.dueTimed = true;
    if (n.repeatAfter) {
      out.repeatMode = n.repeatMode ?? null;
      out.repeatAfter = n.repeatAfter;
      out.repeatWeekdays = n.repeatWeekdays ?? null;
      const until = rel(n.repeatUntil, false);
      if (until) out.repeatUntil = until;
      out.repeatCount = n.repeatCount ?? null;
      const day = monthlyDay(n, timeZone);
      if (day) out.repeatDay = day;
    }
    if (n.repeatResetSubtasks === false) out.repeatResetSubtasks = false;
    if (!isProject && n.isChecklist) {
      out.isChecklist = true;
      out.checklist = input.checklists.get(n.id) ?? [];
    }
    out.children = childrenOf(n).map((c) => convert(c, below));
    return out;
  };

  const tree: TemplateTree = {
    version: TEMPLATE_VERSION,
    kind: root.type === NodeType.PROJECT ? 'project' : 'task',
    root: convert(root, null),
    relations: [],
  };
  const seen = new Set<string>();
  for (const r of input.relations) {
    const from = index.get(r.nodeId);
    const to = index.get(r.relatedId);
    if (from === undefined || to === undefined || from === to) continue;
    const key = `${from}:${to}:${r.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tree.relations.push({ from, to, kind: r.kind });
  }
  assertSize(tree);
  return tree;
}

export function assertSize(tree: TemplateTree): void {
  if (Buffer.byteLength(JSON.stringify(tree), 'utf8') > MAX_TEMPLATE_BYTES)
    throw new BadRequestException(TEMPLATE_TOO_LARGE);
}

/** Every node of a template in pre-order, with the index of its parent and of the nearest project at or above it. */
export function walk(
  tree: TemplateTree,
): { node: TemplateNode; index: number; parent: number | null; project: number | null }[] {
  const out: { node: TemplateNode; index: number; parent: number | null; project: number | null }[] = [];
  const visit = (node: TemplateNode, parent: number | null, project: number | null) => {
    const index = out.length;
    const own = node.type === 'project' ? index : project;
    out.push({ node, index, parent, project: own });
    for (const c of node.children) visit(c, index, own);
  };
  visit(tree.root, null, null);
  return out;
}

export function countTasks(tree: TemplateTree): number {
  return walk(tree).filter((w) => w.node.type === 'task').length;
}

export function hasDates(tree: TemplateTree): boolean {
  return walk(tree).some(({ node }) => node.start || node.due || node.repeatUntil);
}

/** The same template with every text passed through `fn` (built-ins store message keys). */
export function mapTexts(tree: TemplateTree, fn: (text: string) => string): TemplateTree {
  const map = (n: TemplateNode): TemplateNode => ({
    ...n,
    title: fn(n.title),
    description: n.description ? fn(n.description) : n.description,
    ...(n.buckets ? { buckets: n.buckets.map((b) => ({ ...b, title: fn(b.title) })) } : {}),
    labels: n.labels.map((l) => (l.builtinKey ? l : { ...l, title: fn(l.title) })),
    ...(n.checklist ? { checklist: n.checklist.map(fn) } : {}),
    children: n.children.map(map),
  });
  return { ...tree, root: map(tree.root) };
}

/** A node of a template as it will be created, with real dates. */
export interface PlannedNode {
  index: number;
  parent: number | null;
  project: number | null;
  node: TemplateNode;
  startDate: Date | null;
  dueDate: Date | null;
  repeatUntil: Date | null;
  /** What `nodes.repeatAnchor` starts with, for a series that belongs to a later day (`repeatDay`). */
  repeatAnchor: string | null;
}

/** A template date when the template starts on `startDay`: a time of day in `timeZone`, or without one a whole day. */
export function dateOf(at: DayTime | undefined, timed: boolean, startDay: Day, timeZone: string): Date | null {
  if (!at) return null;
  const [hour, minute] = (timed ? at.time : '12:00').split(':').map(Number);
  const day = addDaysZoned({ ...startDay, hour: 0, minute: 0, second: 0, ms: 0 }, at.day);
  return fromZoned({ ...day, hour: hour || 0, minute: minute || 0, second: 0, ms: 0 }, dateZone(timed, timeZone));
}

/** Lay a template out on the calendar, starting on `startDay`. */
export function plan(tree: TemplateTree, startDay: Day, timeZone: string): PlannedNode[] {
  return walk(tree).map(({ node, index, parent, project }) => {
    const dueDate = dateOf(node.due, node.dueTimed === true, startDay, timeZone);
    return {
      index,
      parent,
      project,
      node,
      startDate: dateOf(node.start, node.startTimed === true, startDay, timeZone),
      dueDate,
      repeatUntil: dateOf(node.repeatUntil, false, startDay, timeZone),
      repeatAnchor: node.repeatDay ? monthEndAnchor(node.repeatDay, dueDate, node.dueTimed === true, timeZone) : null,
    };
  });
}

/** "YYYY-MM-DD" as a calendar day (400 for anything else). */
export function parseDay(value: string): Day {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) throw new BadRequestException('Invalid start date');
  const day = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  const check = new Date(Date.UTC(day.year, day.month - 1, day.day));
  if (!isSaneYear(day.year) || check.getUTCMonth() !== day.month - 1 || check.getUTCDate() !== day.day)
    throw new BadRequestException('Invalid start date');
  return day;
}
