import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Not, Repository } from 'typeorm';
import { diffFields, fullOldTexts, type FieldChanges } from '../../common/diff-fields';
import { omit } from '../../common/omit';
import { tokenLimitOf } from '../../common/request-context';
import { sqlRunner } from '../../common/sql';
import { existsSync, unlink } from 'fs';
import { resolve } from 'path';
import { Node, NodeType, NodeStatus } from './node.entity';
import { DomainEvents } from '../../common/domain-events';
import {
  datedNodesBelow,
  deleteNodes,
  doneTaskIdsBelow,
  markTrashed,
  projectDeadlineChain,
  projectIdsOf,
  relativeReminders,
  reopen,
  subtreeIds,
  trashedBefore,
  unmarkTrashed,
  UNDER_ARCHIVED_SQL,
  IN_TOKEN_REACH_SQL,
  VISIBLE_TO_USER_SQL,
} from './node-sql';
import { isRecurring, recurrenceOnCompletion } from './node-recurrence';
import { daysBeforeAt, fromZoned, safeTimeZone, toZoned } from '../../common/zoned-time';
import { earliestDeadline, exceedsDeadline, type Deadline } from '../../common/deadline';
import { KanbanBucket } from '../kanban-bucket/kanban-bucket.entity';
import { Translator } from '../../i18n/translator.service';
import {
  checklistCounts,
  checklistTitles,
  itemsToText,
  linesToItems,
  ONLY_TASKS_CHECKLIST,
  replaceChecklist,
  untickChecklists,
  type ChecklistCount,
} from './node-checklist';

/** The statuses every project keeps a Kanban bucket for, in board order. */
export const BUCKET_STATUSES = [NodeStatus.OPEN, NodeStatus.IN_PROGRESS, NodeStatus.DONE] as const;
export const UNKNOWN_BUCKET = 'Unknown kanban bucket';
export const BUCKET_STATUS_MISMATCH = 'The status does not match the kanban bucket';

/** The deadline a node lives under: the strictest due date of its project and the projects above it. */
export type ProjectDeadline = Deadline & { projectId: number };

export const SUBPROJECT_AFTER_PARENT = 'A subproject cannot be due after a project above it';
/** "Due after the project deadline: N tasks, M subprojects" (the frontend matches this shape). */
export function dueAfterDeadlineMessage(tasks: number, subprojects: number): string {
  return `Due after the project deadline: ${tasks} tasks, ${subprojects} subprojects`;
}

/** Which archived nodes a list shows (see `NodeFilter.archived`). */
export type ArchiveScope = 'hide' | 'include' | 'only';

export interface NodeFilter {
  userId?: number;
  type?: NodeType;
  parentId?: number | null;
  status?: NodeStatus;
  search?: string;
  sort?: string;
  order?: 'ASC' | 'DESC';
  page?: number;
  limit?: number;
  /**
   * Archived nodes (and everything below an archived node): `hide` (default) leaves them out; a list
   * of one parent's children (`parentId`) then hides only children archived themselves, so an opened
   * archived project still shows what is inside. `include` keeps them; `only` lists archived nodes themselves.
   */
  archived?: ArchiveScope;
  priority?: number;
  dueBefore?: Date;
  dueAfter?: Date;
  /** With dueBefore: tasks without a due date match too. */
  includeUndated?: boolean;
  excludeDone?: boolean;
  /** Only tasks that repeat. */
  recurringOnly?: boolean;
  /** Only tasks past due at `now`; whole-day ones count from `dayStart`, the start of today (`overdueBounds`). */
  overdue?: { now: Date; dayStart: Date };
  /** Only nodes in this user's Inbox (created by them and not sorted yet). */
  inboxOf?: number;
}

const UPLOADS_DIR = resolve(process.cwd(), 'uploads');
const CHUNK = 500;
const MAX_TREE_DEPTH = 64;
/** Safety ceiling for list endpoints that did not ask for a page size. */
const MAX_LIST = 1000;
const marks = (n: number) => Array(n).fill('?').join(',');

@Injectable()
export class NodeService {
  constructor(
    @InjectRepository(Node)
    private readonly nodeRepository: Repository<Node>,
    private readonly events: DomainEvents,
    private readonly translator: Translator,
  ) {}

  async findAll(filter: NodeFilter = {}): Promise<Node[]> {
    const qb = this.nodeRepository.createQueryBuilder('node');

    if (filter.type) {
      qb.andWhere('node.type = :type', { type: filter.type });
    }

    if (filter.userId !== undefined) {
      // Same rules as NodeAccessService.level(): a node is visible when it sits at or
      // below a project the user owns or was granted (directly or via a team), or
      // below a personal top-level task they created or are assigned to. Any depth; cycle-safe (UNION).
      qb.andWhere(VISIBLE_TO_USER_SQL, { uid: filter.userId });
      const token = tokenLimitOf(filter.userId);
      if (token) {
        const { projects, personal } = token.limit;
        // An empty list is not valid SQL, and no node has the id 0.
        qb.andWhere(IN_TOKEN_REACH_SQL, { tokenProjects: [0, ...projects.keys()], tokenPersonal: personal ? 1 : 0 });
      }
    }

    const archived = filter.archived ?? 'hide';
    if (archived === 'only') qb.andWhere('node.isArchived = true');
    else if (archived === 'hide') {
      qb.andWhere(filter.parentId != null ? 'node.isArchived = false' : `NOT ${UNDER_ARCHIVED_SQL}`);
    }

    if (filter.parentId !== undefined) {
      if (filter.parentId === null) {
        qb.andWhere('node.parentId IS NULL');
      } else {
        qb.andWhere('node.parentId = :parentId', { parentId: filter.parentId });
      }
    }

    if (filter.status) {
      qb.andWhere('node.status = :status', { status: filter.status });
    }
    if (filter.excludeDone) qb.andWhere("(node.status IS NULL OR node.status != 'done')");
    if (filter.recurringOnly) qb.andWhere('node.repeatAfter > 0');
    if (filter.inboxOf !== undefined) {
      qb.andWhere('node.inbox = true AND node.createdBy = :inboxOf', { inboxOf: filter.inboxOf });
    }
    if (filter.priority !== undefined) qb.andWhere('node.priority = :priority', { priority: filter.priority });
    if (filter.dueBefore) {
      qb.andWhere(
        filter.includeUndated ? '(node.dueDate IS NULL OR node.dueDate <= :dueBefore)' : 'node.dueDate <= :dueBefore',
        { dueBefore: filter.dueBefore },
      );
    }
    if (filter.dueAfter) qb.andWhere('node.dueDate >= :dueAfter', { dueAfter: filter.dueAfter });
    if (filter.overdue) {
      qb.andWhere('(node.dueDate < :odNow AND (node.dueHasTime = true OR node.dueDate < :odDayStart))', {
        odNow: filter.overdue.now,
        odDayStart: filter.overdue.dayStart,
      });
    }

    if (filter.search) {
      qb.andWhere('(node.name LIKE :s OR node.title LIKE :s OR node.description LIKE :s)', {
        s: `%${filter.search.replace(/[\\%_]/g, (c) => '\\' + c)}%`,
      });
    }

    const sortField =
      filter.sort === 'title'
        ? 'node.title'
        : filter.sort === 'name'
          ? 'node.name'
          : filter.sort === 'priority'
            ? 'node.priority'
            : filter.sort === 'status'
              ? 'node.status'
              : filter.sort === 'dueDate'
                ? filter.order === 'DESC'
                  ? "COALESCE(node.dueDate, '1000-01-01')"
                  : "COALESCE(node.dueDate, '9999-12-31')"
                : filter.sort === 'createdAt'
                  ? 'node.createdAt'
                  : filter.sort === 'updatedAt'
                    ? 'node.updatedAt'
                    : 'node.position';
    const sortOrder = filter.order === 'DESC' ? 'DESC' : 'ASC';
    qb.orderBy(sortField, sortOrder).addOrderBy('node.createdAt', 'DESC');

    // Always bounded: an explicit limit is honoured, otherwise a generous safety ceiling.
    const limit = Math.min(filter.limit ?? MAX_LIST, MAX_LIST);
    const page = filter.limit ? (filter.page ?? 1) : 1;
    qb.skip((page - 1) * limit).take(limit);

    return qb.getMany();
  }

  async findById(id: number): Promise<Node | null> {
    const node = await this.nodeRepository.findOne({ where: { id }, relations: { parent: true, children: true } });
    // A project's parent row is never returned, only `parentId`: a grant on a subproject does not let anyone read
    // the project above it. (A task's parent is the project or task it sits in, which its reader can read.)
    if (node?.type === NodeType.PROJECT) delete node.parent;
    if (node?.children) node.children = node.children.filter((c) => c.type !== NodeType.IDEA);
    return node;
  }

  /** Ideas hanging under a node are private to their creator, so they are never part of a node's children. */
  async findChildren(parentId: number): Promise<Node[]> {
    return this.nodeRepository.find({
      // Archived children are shown only on the Archive page (their own subtree comes with them when opened).
      where: { parentId, type: Not(NodeType.IDEA), isArchived: false },
      order: { position: 'ASC', createdAt: 'DESC' },
    });
  }

  /** Recursively load the full tree for a given root node */
  async findTree(rootId: number): Promise<Node | null> {
    const root = await this.findById(rootId);
    if (!root) return null;
    root.children = await this.loadChildrenRecursive(rootId);
    return root;
  }

  /** Depth- and cycle-safe: each node is visited once, nesting is capped. */
  private async loadChildrenRecursive(
    parentId: number,
    seen = new Set<number>([parentId]),
    depth = 0,
  ): Promise<Node[]> {
    if (depth >= MAX_TREE_DEPTH) return [];
    const children = (await this.findChildren(parentId)).filter((c) => !seen.has(c.id));
    for (const child of children) seen.add(child.id);
    for (const child of children) {
      child.children = await this.loadChildrenRecursive(child.id, seen, depth + 1);
    }
    return children;
  }

  /** Tell subscribers (webhooks) what happened to a node. `projectId` is only needed when the node is about to vanish. */
  private announce(
    action: 'created' | 'updated' | 'deleted' | 'restored',
    node: Node,
    projectId?: number | null,
    audit: {
      actorId?: number | null;
      changes?: FieldChanges | Record<string, unknown>;
      before?: object;
      undo?: Record<string, unknown>;
      /** The project it was in before, when it may have moved. */
      fromProjectId?: number;
    } = {},
  ) {
    const isProject = node.type === NodeType.PROJECT;
    const isIdea = node.type === NodeType.IDEA;
    // Children and parent are relations, not the node's own fields.
    const data = omit(node, 'parent', 'children');
    this.events.emit({
      name: `${node.type}.${action}`,
      data,
      nodeId: node.id,
      // An idea is private: it never belongs to a project's history and never reaches webhooks.
      ...(isIdea ? { projectId: null, auditOnly: true } : {}),
      ...(isProject ? { projectId: node.id } : !isIdea && projectId !== undefined ? { projectId } : {}),
      owner: isProject ? (node.ownerId ?? null) : (node.createdBy ?? null),
      ...(audit.actorId !== undefined ? { actorId: audit.actorId } : {}),
      ...(audit.changes ? { changes: audit.changes } : {}),
      ...(audit.undo ? { undo: audit.undo } : {}),
      ...(!isProject && audit.fromProjectId !== undefined ? { fromProjectId: audit.fromProjectId } : {}),
      ...(audit.before && audit.changes ? this.undoOf(audit.before, audit.changes as FieldChanges) : {}),
    });
  }

  /** The full old texts an update shortened in `changes`, so undo can put them back exactly. */
  private undoOf(before: object, changes: FieldChanges): { undo?: Record<string, unknown> } {
    const texts = fullOldTexts(before, changes);
    return texts ? { undo: { before: texts } } : {};
  }

  /**
   * Announce a node created outside `create` (a subtree built from a template in one transaction):
   * one event for its root, so activity and webhooks see one new project or task, not every node below it.
   * `count`: how many nodes were created, which is what an API token's change limit counts (TokenChangeLimitService).
   */
  announceCreated(node: Node, actorId: number, count: number): void {
    this.announce('created', node, undefined, { actorId, undo: { count } });
  }

  /** The project a node belongs to (the node itself for a project), or null for a personal task. */
  async projectIdOf(node: Pick<Node, 'id' | 'type' | 'parentId'>): Promise<number | null> {
    let cur: Pick<Node, 'id' | 'type' | 'parentId'> | null = node;
    for (let depth = 0; cur && depth < MAX_TREE_DEPTH; depth++) {
      if (cur.type === NodeType.PROJECT) return cur.id;
      if (cur.parentId == null) return null;
      cur = await this.nodeRepository.findOne({
        where: { id: cur.parentId },
        select: { id: true, type: true, parentId: true },
      });
    }
    return null;
  }

  /** The project of each node in one query (absent: outside any project). */
  async projectIdsOf(ids: number[]): Promise<Map<number, number>> {
    return ids.length ? projectIdsOf(sqlRunner(this.nodeRepository.manager), ids) : new Map();
  }

  /** The effective deadline of each given project (absent: no due date on it or on any project above it). */
  async projectDeadlines(
    projectIds: number[],
    timeZone: string,
    m: EntityManager = this.nodeRepository.manager,
  ): Promise<Map<number, ProjectDeadline>> {
    const out = new Map<number, ProjectDeadline>();
    if (!projectIds.length) return out;
    const byStart = new Map<number, ProjectDeadline[]>();
    for (const r of await projectDeadlineChain(sqlRunner(m), [...new Set(projectIds)])) {
      const list = byStart.get(r.start) ?? [];
      list.push({ date: r.dueDate, hasTime: r.dueHasTime, projectId: r.id });
      byStart.set(r.start, list);
    }
    for (const [start, list] of byStart) {
      const best = earliestDeadline(list, timeZone);
      if (best) out.set(start, best);
    }
    return out;
  }

  /** The deadline each given node lives under (absent: a personal task, or no project deadline above it). */
  async deadlinesOf(
    ids: number[],
    timeZone: string,
    m: EntityManager = this.nodeRepository.manager,
  ): Promise<Map<number, ProjectDeadline>> {
    const out = new Map<number, ProjectDeadline>();
    if (!ids.length) return out;
    const projectOf = await projectIdsOf(sqlRunner(m), ids);
    const projectIds = [...new Set(projectOf.values())].filter((id) => Number.isFinite(id));
    const deadlines = await this.projectDeadlines(projectIds, timeZone, m);
    for (const id of ids) {
      const d = deadlines.get(projectOf.get(id) ?? -1);
      if (d) out.set(id, d);
    }
    return out;
  }

  /**
   * A project's due date must fit the projects above it and everything inside it: a subproject cannot be due
   * after a project above it, and the project's effective deadline (its own or one above, whichever ends first)
   * cannot fall before an open task or a subproject below it. Tasks themselves are never refused (they are
   * only warned about); this guards the project side. `checkBelow` is off for a project that has nothing yet.
   */
  private async assertProjectDeadline(
    m: EntityManager,
    project: Pick<Node, 'id' | 'parentId' | 'dueDate' | 'dueHasTime'>,
    timeZone: string,
    checkBelow: boolean,
  ): Promise<void> {
    const parentId = project.parentId ?? null;
    const above =
      parentId != null ? ((await this.projectDeadlines([parentId], timeZone, m)).get(parentId) ?? null) : null;
    const own: Deadline | null = project.dueDate
      ? { date: new Date(project.dueDate), hasTime: !!project.dueHasTime }
      : null;
    if (own && above && exceedsDeadline(own.date, own.hasTime, above, timeZone)) {
      throw new BadRequestException(SUBPROJECT_AFTER_PARENT);
    }
    const effective = earliestDeadline([own, above], timeZone);
    if (!effective || !checkBelow) return;
    let tasks = 0;
    let subprojects = 0;
    for (const r of await datedNodesBelow(sqlRunner(m), project.id)) {
      if (!exceedsDeadline(r.dueDate, r.dueHasTime, effective, timeZone)) continue;
      if (r.type === NodeType.PROJECT) subprojects++;
      else tasks++;
    }
    if (tasks || subprojects) throw new BadRequestException(dueAfterDeadlineMessage(tasks, subprojects));
  }

  /** Does `data` change what a project's deadline check looks at (its due date or where it sits)? */
  private touchesDeadline(existing: Node, data: Partial<Node>): boolean {
    const time = (d: Date | null | undefined) => (d ? new Date(d).getTime() : null);
    return (
      (data.dueDate !== undefined && time(data.dueDate) !== time(existing.dueDate)) ||
      (data.dueHasTime !== undefined && !!data.dueHasTime !== !!existing.dueHasTime) ||
      (data.parentId !== undefined && (data.parentId ?? null) !== (existing.parentId ?? null))
    );
  }

  /** A subproject belongs to whoever owns the project it is created in, also when a collaborator creates it. */
  async subprojectOwner(parentId: number, creatorId?: number | null): Promise<number | undefined> {
    const parent = await this.nodeRepository.findOne({ where: { id: parentId }, select: { id: true, ownerId: true } });
    return parent?.ownerId ?? creatorId ?? undefined;
  }

  async create(input: Partial<Node>, actorId?: number): Promise<Node> {
    const data = { ...input };
    if (data.type === NodeType.PROJECT && data.parentId != null) {
      data.ownerId = await this.subprojectOwner(data.parentId, data.ownerId);
    }
    if (data.type === NodeType.PROJECT && data.dueDate && data.parentId != null) {
      const m = this.nodeRepository.manager;
      await this.assertProjectDeadline(
        m,
        { id: 0, parentId: data.parentId, dueDate: data.dueDate, dueHasTime: !!data.dueHasTime },
        await this.timeZoneOf(m, actorId),
        false,
      );
    }
    const node = this.nodeRepository.create(this.applyTimeFlags(null, await this.applyBucketRules(null, data)));
    const saved = await this.nodeRepository.save(node);
    if (saved.type === NodeType.PROJECT) await this.seedBuckets(saved.id, actorId ?? saved.ownerId);
    this.announce('created', saved, undefined, { actorId: actorId ?? null });
    return saved;
  }

  /** A new project starts with one Kanban bucket per status, titled in the creator's saved language. */
  private async seedBuckets(projectId: number, userId?: number | null): Promise<void> {
    const m = this.nodeRepository.manager;
    const rows: { language?: string | null }[] = userId
      ? await m.query('SELECT language FROM users WHERE id = ?', [userId])
      : [];
    const lang = rows[0]?.language;
    await m.getRepository(KanbanBucket).insert(
      BUCKET_STATUSES.map((status, position) => ({
        projectId,
        status,
        position,
        title: this.translator.t(lang, `kanban.default.${status}`),
      })),
    );
  }

  /** A duplicated project gets the same columns as its original (instead of the defaults). */
  private async copyBuckets(fromId: number, toId: number): Promise<void> {
    const repo = this.nodeRepository.manager.getRepository(KanbanBucket);
    const source = await repo.find({ where: { projectId: fromId }, order: { position: 'ASC', id: 'ASC' } });
    if (!source.length) return;
    await repo.delete({ projectId: toId });
    await repo.insert(
      source.map(({ title, status, position, limit }) => ({ projectId: toId, title, status, position, limit })),
    );
  }

  /**
   * Kanban rules for a task write. Placing a task in a bucket gives it the bucket's status; the
   * bucket must belong to the task's project. A task that changes parent leaves its bucket unless
   * a new one comes with the change. Projects never have a bucket. A status change without a bucket
   * is reconciled after saving (`releaseMismatchedBuckets`).
   */
  private async applyBucketRules(existing: Node | null, data: Partial<Node>): Promise<Partial<Node>> {
    const type = existing?.type ?? data.type;
    if (data.bucketId === undefined) {
      const parentChanged = existing && data.parentId !== undefined && data.parentId !== existing.parentId;
      return parentChanged && existing.bucketId != null ? { ...data, bucketId: null } : data;
    }
    if (data.bucketId === null) return data;
    if (type !== NodeType.TASK) throw new BadRequestException(UNKNOWN_BUCKET);
    const bucket = await this.nodeRepository.manager
      .getRepository(KanbanBucket)
      .findOne({ where: { id: data.bucketId } });
    const parentId = data.parentId !== undefined ? data.parentId : (existing?.parentId ?? null);
    const projectId = await this.projectIdOf({ id: existing?.id ?? 0, type: NodeType.TASK, parentId });
    if (!bucket || projectId == null || bucket.projectId !== projectId) throw new BadRequestException(UNKNOWN_BUCKET);
    if (data.status != null && data.status !== bucket.status) throw new BadRequestException(BUCKET_STATUS_MISMATCH);
    return { ...data, status: bucket.status };
  }

  /**
   * After a move, tasks below the moved nodes may still sit in buckets of the project they left:
   * take them out of any bucket that is not one of their (new) project's.
   */
  private async releaseForeignSubtreeBuckets(m: EntityManager, rootIds: number[]): Promise<void> {
    const below = (await subtreeIds(sqlRunner(m), rootIds, 'live')).filter((id) => !rootIds.includes(id));
    if (!below.length) return;
    const projects = await projectIdsOf(sqlRunner(m), below);
    const byProject = new Map<number | null, number[]>();
    for (const id of below) {
      const p = projects.get(id) ?? null;
      byProject.set(p, [...(byProject.get(p) ?? []), id]);
    }
    for (const [projectId, ids] of byProject) {
      const qb = m
        .createQueryBuilder()
        .update(Node)
        .set({ bucketId: null })
        .where({ id: In(ids) })
        .andWhere('bucketId IS NOT NULL');
      if (projectId !== null) {
        qb.andWhere('bucketId NOT IN (SELECT b.id FROM kanban_buckets b WHERE b.projectId = :projectId)', {
          projectId,
        });
      }
      await qb.execute();
    }
  }

  /** Tasks whose status no longer matches their bucket's leave it (they show in the first bucket of their status). */
  private async releaseMismatchedBuckets(m: EntityManager, ids: number[]): Promise<void> {
    if (!ids.length) return;
    await m
      .createQueryBuilder()
      .update(Node)
      .set({ bucketId: null })
      .where({ id: In(ids) })
      .andWhere('bucketId IS NOT NULL')
      .andWhere('(status IS NULL OR status <> (SELECT b.status FROM kanban_buckets b WHERE b.id = bucketId))')
      .execute();
  }

  /**
   * Completing a repeating task does not leave it done: it starts its next cycle (open again, no
   * progress, subtasks unticked unless the task opts out, dates and reminders moved on) until its series ends. Every completion
   * of a repeating task is kept in its history. Everything else is a plain update.
   * `actorId` is who saves it: the next date is worked out in their time zone.
   */
  async update(id: number, input: Partial<Node>, actorId?: number): Promise<Node | null> {
    const m = this.nodeRepository.manager;
    const existing = await this.nodeRepository.findOne({ where: { id } });
    const left = input.parentId !== undefined ? await this.projectIdsOf([id]) : null;
    // Dropping a task into a bucket sets its status first, so a "done" bucket completes a repeating task too.
    const data = this.applyTimeFlags(existing, await this.applyBucketRules(existing, input));
    // Switching between text and checklist turns description lines into items or items into lines.
    const checklist = existing ? await this.checklistSwitch(m, existing, data) : null;
    let change = data;
    let shiftMs: number | null = null;
    let completed: Node | null = null;
    let cycled = false;
    if (existing?.type === NodeType.PROJECT && this.touchesDeadline(existing, data)) {
      await this.assertProjectDeadline(
        m,
        {
          id,
          parentId: data.parentId !== undefined ? data.parentId : existing.parentId,
          dueDate: data.dueDate !== undefined ? data.dueDate : existing.dueDate,
          dueHasTime: data.dueHasTime !== undefined ? data.dueHasTime : existing.dueHasTime,
        },
        await this.timeZoneOf(m, actorId),
        true,
      );
    }
    if (existing && this.completesRepeatingTask(existing, data)) {
      completed = existing;
      const timeZone = await this.timeZoneOf(m, actorId);
      // The project deadline ends the series like `repeatUntil` would (nothing is stored: a later deadline lets it go on).
      const deadline = (await this.deadlinesOf([id], timeZone, m)).get(id) ?? null;
      const recurrence = recurrenceOnCompletion(existing, data, new Date(), timeZone, deadline);
      if (recurrence) {
        ({ shiftMs, ...change } = recurrence);
        cycled = true;
      }
    }
    // Moving it under a project or task, or completing it, sorts it out of the creator's Inbox.
    if (
      existing?.inbox &&
      ((data.parentId != null && data.parentId !== existing.parentId) || data.status === NodeStatus.DONE)
    ) {
      change = { ...change, inbox: false };
    }
    if (checklist) {
      await m.transaction(async (tm) => {
        await tm.getRepository(Node).update(id, change);
        await replaceChecklist(tm, id, checklist.items);
      });
    } else {
      await this.nodeRepository.update(id, change);
    }
    if (change.status !== undefined) await this.releaseMismatchedBuckets(m, [id]);
    if (existing && change.parentId !== undefined && change.parentId !== existing.parentId) {
      await this.releaseForeignSubtreeBuckets(m, [id]);
    }
    if (completed) {
      const counts = await this.checklistCountsOf(m, [{ ...completed, ...change } as Node]);
      await this.recordCompletion(m, completed, data, actorId, counts.get(id));
    }
    if (cycled && existing) {
      await this.rearmReminders(m, [id], shiftMs);
      if (this.resetsSubtasks(existing, data)) {
        await this.reopenSubtasks(m, [id]);
        if (existing.isChecklist) await untickChecklists(m, [id]);
      }
    }
    if (change.dueDate !== undefined) await this.realignRelativeReminders(m, [id]);
    const node = await this.findById(id);
    if (node) {
      const changes = existing ? diffFields(existing, change) : {};
      this.announce('updated', node, undefined, {
        actorId: actorId ?? null,
        changes,
        before: existing ?? undefined,
        fromProjectId: left?.get(id),
      });
    }
    return node;
  }

  /**
   * When `data` switches a task between text and checklist mode: the items it ends up with (none when
   * going back to text) and the description set on `data` (cleared, or the items as lines). Null: no switch.
   * Only tasks can be checklists.
   */
  private async checklistSwitch(
    m: EntityManager,
    existing: Node,
    data: Partial<Node>,
  ): Promise<{ items: string[] } | null> {
    if (data.isChecklist === undefined) return null;
    if (existing.type !== NodeType.TASK) {
      if (data.isChecklist) throw new BadRequestException(ONLY_TASKS_CHECKLIST);
      delete data.isChecklist;
      return null;
    }
    if (!!data.isChecklist === !!existing.isChecklist) {
      delete data.isChecklist;
      return null;
    }
    const description = data.description !== undefined ? data.description : existing.description;
    if (data.isChecklist) {
      data.description = '';
      return { items: linesToItems(description) };
    }
    data.description = itemsToText(description, await checklistTitles(m, existing.id));
    return { items: [] };
  }

  /** Item counts of the checklist tasks among `nodes` (at their current state, so before any reset). */
  private async checklistCountsOf(m: EntityManager, nodes: Node[]): Promise<Map<number, ChecklistCount>> {
    const ids = nodes.filter((n) => n.isChecklist).map((n) => n.id);
    const counts = await checklistCounts(m, ids);
    // A checklist task without items still records 0/0, so its cycles are told apart from text tasks.
    for (const id of ids) if (!counts.has(id)) counts.set(id, { done: 0, total: 0 });
    return counts;
  }

  /** Is saving `change` over `existing` the completion of a task that repeats (whether or not it goes on)? */
  private completesRepeatingTask(existing: Node, change: Partial<Node>): boolean {
    if (change.status !== NodeStatus.DONE || existing.status === NodeStatus.DONE) return false;
    return isRecurring({
      type: existing.type,
      repeatAfter: change.repeatAfter !== undefined ? change.repeatAfter : existing.repeatAfter,
    });
  }

  /** Does a new cycle of `existing` (saved with `change`) untick its done subtasks? On unless the task opts out. */
  private resetsSubtasks(existing: Node, change: Partial<Node>): boolean {
    const value = change.repeatResetSubtasks !== undefined ? change.repeatResetSubtasks : existing.repeatResetSubtasks;
    return value !== false;
  }

  /** What "overdue" means right now for this user: past `now`, or for a whole-day task, before today began in their zone. */
  async overdueBounds(userId?: number, now = new Date()): Promise<{ now: Date; dayStart: Date }> {
    const tz = await this.userTimeZone(userId);
    return { now, dayStart: fromZoned({ ...toZoned(now, tz), hour: 0, minute: 0, second: 0, ms: 0 }, tz) };
  }

  /**
   * The time-of-day flags follow their dates: a date that is cleared loses its time, and a flag cannot be
   * set on a date that is not there. A flag left out stays as it was, so moving a date keeps its time.
   */
  private applyTimeFlags(existing: Node | null, data: Partial<Node>): Partial<Node> {
    const out = { ...data };
    for (const [date, flag] of [
      ['dueDate', 'dueHasTime'],
      ['startDate', 'startHasTime'],
    ] as const) {
      const value = out[date] !== undefined ? out[date] : existing?.[date];
      if (!value && (out[flag] === true || (out[date] === null && existing?.[flag]))) out[flag] = false;
    }
    return out;
  }

  /** The time zone a user's calendar dates are counted in. */
  async userTimeZone(userId?: number): Promise<string> {
    return this.timeZoneOf(this.nodeRepository.manager, userId);
  }

  private async timeZoneOf(m: EntityManager, userId?: number): Promise<string> {
    if (!userId) return 'UTC';
    const rows = await m.query('SELECT timezone FROM users WHERE id = ?', [userId]);
    return safeTimeZone(rows?.[0]?.timezone);
  }

  /** One row in the task's completion history: when it was ticked off, by whom, and which due date it was for. */
  private async recordCompletion(
    m: EntityManager,
    task: Node,
    change: Partial<Node>,
    actorId?: number,
    items?: ChecklistCount,
  ): Promise<void> {
    const due = change.dueDate !== undefined ? change.dueDate : task.dueDate;
    await m.query(
      'INSERT INTO task_completions (nodeId, completedAt, completedBy, dueDate, itemsDone, itemsTotal) VALUES (?, ?, ?, ?, ?, ?)',
      [task.id, new Date(), actorId ?? null, due ?? null, items?.done ?? null, items?.total ?? null],
    );
  }

  /** A new cycle starts with a clean slate: done subtasks (at any depth) are open again. Callers check `resetsSubtasks`. */
  private async reopenSubtasks(m: EntityManager, parentIds: number[]): Promise<void> {
    const q = sqlRunner(m);
    await reopen(q, await doneTaskIdsBelow(q, parentIds));
  }

  /**
   * A new cycle starts: reminders move on with the due date and fire again, unless the moved time is
   * already past (completing a task very late must not set off a burst of reminders). Without a previous
   * due date there is nothing to move them relative to, so they are left alone.
   */
  private async rearmReminders(m: EntityManager, nodeIds: number[], shiftMs: number | null): Promise<void> {
    if (!nodeIds.length || shiftMs === null) return;
    const seconds = Math.round(shiftMs / 1000);
    const moved = 'DATE_ADD(reminderDate, INTERVAL ? SECOND)';
    // MariaDB applies SET left to right, so sentAt must be assigned before reminderDate changes.
    await m.query(
      `UPDATE task_reminders SET sentAt = CASE WHEN ${moved} > ? THEN NULL ELSE COALESCE(sentAt, ?) END, reminderDate = ${moved}
        WHERE nodeId IN (${marks(nodeIds.length)})`,
      [seconds, new Date(), new Date(), seconds, ...nodeIds],
    );
  }

  /**
   * Reminders set as "N days before the due date at HH:MM" follow the due date: recalculated in their
   * creator's time zone, and armed again when the new time is still ahead (one already past is marked
   * sent, so moving a due date never fires a burst of stale reminders). Without a due date they stay.
   */
  private async realignRelativeReminders(m: EntityManager, nodeIds: number[]): Promise<void> {
    if (!nodeIds.length) return;
    const now = new Date();
    for (const r of await relativeReminders(sqlRunner(m), nodeIds)) {
      if (!r.dueDate) continue;
      const at = daysBeforeAt(new Date(r.dueDate), r.daysBefore, r.atTime, safeTimeZone(r.timezone));
      await m.query(
        `UPDATE task_reminders SET reminderDate = ?, sentAt = CASE WHEN ? > ? THEN NULL ELSE COALESCE(sentAt, ?) END
          WHERE id = ?`,
        [at, at, now, now, r.id],
      );
    }
  }

  /** Apply the same changes to many nodes atomically: all of them or none. */
  async updateMany(ids: number[], input: Partial<Node>, actorId?: number): Promise<Node[]> {
    // Bulk edits never place tasks in a bucket; moving them elsewhere takes them out of theirs.
    const data: Partial<Node> = { ...input };
    delete data.bucketId;
    // Switching modes converts each task's body, which is a per-task edit.
    if (data.isChecklist !== undefined) throw new BadRequestException('Switch checklist mode one task at a time');
    // A cleared date loses its time of day (a flag on its own is ignored: the dates differ per node).
    if (data.dueDate === null) data.dueHasTime = false;
    else if (data.dueDate === undefined) delete data.dueHasTime;
    if (data.startDate === null) data.startHasTime = false;
    else if (data.startDate === undefined) delete data.startHasTime;
    if (data.parentId !== undefined) data.bucketId = null;
    const existing = await this.nodeRepository.find({ where: { id: In(ids) } });
    const left = data.parentId !== undefined ? await this.projectIdsOf(ids) : null;
    await this.nodeRepository.manager.transaction(async (m) => {
      const repo = m.getRepository(Node);
      // Repeating tasks that this completes each start their next cycle (or end their series); the rest get the plain change.
      const repeating =
        data.status === NodeStatus.DONE ? existing.filter((n) => this.completesRepeatingTask(n, data)) : [];
      const timeZone = repeating.length ? await this.timeZoneOf(m, actorId) : 'UTC';
      const deadlines = await this.deadlinesOf(
        repeating.map((n) => n.id),
        timeZone,
        m,
      );
      const cycles = new Map<number, NonNullable<ReturnType<typeof recurrenceOnCompletion>>>();
      for (const node of repeating) {
        const r = recurrenceOnCompletion(node, data, new Date(), timeZone, deadlines.get(node.id) ?? null);
        if (r) cycles.set(node.id, r);
      }
      // Counted before anything is unticked: each completed cycle keeps the items done at that moment.
      const itemCounts = await this.checklistCountsOf(m, repeating);
      const plain = ids.filter((id) => !cycles.has(id));
      if (plain.length) await repo.update(plain, data);
      for (const [id, r] of cycles) {
        const { shiftMs, ...change } = r;
        await repo.update(id, change);
        await this.rearmReminders(m, [id], shiftMs);
      }
      const resetting = repeating.filter((n) => cycles.has(n.id) && this.resetsSubtasks(n, data)).map((n) => n.id);
      if (resetting.length) {
        await this.reopenSubtasks(m, resetting);
        await untickChecklists(
          m,
          repeating.filter((n) => n.isChecklist && resetting.includes(n.id)).map((n) => n.id),
        );
      }
      if (data.status !== undefined) await this.releaseMismatchedBuckets(m, ids);
      if (data.parentId !== undefined) await this.releaseForeignSubtreeBuckets(m, ids);
      // Same as `update`: moved under a parent or completed means sorted out of the Inbox.
      if (data.parentId != null || data.status === NodeStatus.DONE) {
        await repo.update({ id: In(ids), inbox: true }, { inbox: false });
      }
      if (data.dueDate !== undefined || cycles.size) {
        await this.realignRelativeReminders(m, data.dueDate !== undefined ? ids : [...cycles.keys()]);
      }
      for (const node of repeating) await this.recordCompletion(m, node, data, actorId, itemCounts.get(node.id));
    });
    const nodes = await this.nodeRepository.find({
      where: { id: In(ids) },
      relations: { parent: true, children: true },
    });
    for (const n of nodes) if (n.children) n.children = n.children.filter((c) => c.type !== NodeType.IDEA);
    const before = new Map(existing.map((n) => [n.id, n]));
    nodes.forEach((n) => {
      const old = before.get(n.id);
      this.announce('updated', n, undefined, {
        actorId: actorId ?? null,
        changes: old ? diffFields(old, data) : {},
        before: old,
        fromProjectId: left?.get(n.id),
      });
    });
    return nodes;
  }

  /**
   * Give several nodes new start and due dates in one transaction (a Gantt move plus the dependents it pushes).
   * Reminders set relative to a due date follow it; each change is announced like a normal edit.
   */
  async reschedule(
    changes: { id: number; startDate: Date | null; dueDate: Date | null }[],
    actorId?: number,
  ): Promise<Node[]> {
    const ids = changes.map((c) => c.id);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Each task may appear only once');
    for (const c of changes) {
      if (c.startDate && c.dueDate && c.startDate.getTime() > c.dueDate.getTime()) {
        throw new BadRequestException('A task cannot start after it is due');
      }
    }
    const existing = await this.nodeRepository.find({ where: { id: In(ids) } });
    if (existing.length !== ids.length) throw new NotFoundException();
    const before = new Map(existing.map((n) => [n.id, n]));
    const time = (d: Date | null | undefined) => (d ? new Date(d).getTime() : null);
    await this.nodeRepository.manager.transaction(async (m) => {
      const repo = m.getRepository(Node);
      for (const c of changes) await repo.update(c.id, { startDate: c.startDate, dueDate: c.dueDate } as Partial<Node>);
      const dueMoved = changes.filter((c) => time(before.get(c.id)?.dueDate) !== time(c.dueDate)).map((c) => c.id);
      if (dueMoved.length) await this.realignRelativeReminders(m, dueMoved);
    });
    const nodes = await this.nodeRepository.find({ where: { id: In(ids) } });
    for (const n of nodes) {
      const old = before.get(n.id);
      const c = changes.find((x) => x.id === n.id);
      const changesOf =
        old && c ? diffFields(old, { startDate: c.startDate, dueDate: c.dueDate } as Partial<Node>) : {};
      this.announce('updated', n, undefined, { actorId: actorId ?? null, changes: changesOf });
    }
    return nodes;
  }

  /** Take a node out of its creator's Inbox (or put it back). Bookkeeping only: no activity entry or event. */
  async setInbox(id: number, inbox: boolean): Promise<void> {
    await this.nodeRepository.update(id, { inbox });
  }

  async move(id: number, parentId: number | null, actorId?: number): Promise<Node | null> {
    const before = await this.nodeRepository.findOne({
      where: { id },
      select: { id: true, type: true, parentId: true, dueDate: true, dueHasTime: true },
    });
    if (before?.type === NodeType.PROJECT && (before.parentId ?? null) !== parentId) {
      const m = this.nodeRepository.manager;
      await this.assertProjectDeadline(m, { ...before, parentId }, await this.timeZoneOf(m, actorId), true);
    }
    const left = await this.projectIdsOf([id]);
    // null = top level; a bucket belongs to the old project. A node moved under another one is sorted out of the Inbox.
    await this.nodeRepository.update(id, { parentId, bucketId: null, ...(parentId !== null ? { inbox: false } : {}) });
    await this.releaseForeignSubtreeBuckets(this.nodeRepository.manager, [id]);
    const node = await this.findById(id);
    if (node) {
      const changes = { parentId: { from: before?.parentId ?? null, to: parentId } };
      this.announce('updated', node, undefined, { actorId: actorId ?? null, changes, fromProjectId: left.get(id) });
    }
    return node;
  }

  /**
   * Move a node and its whole live subtree to the trash (ideas under it are not part of it). Nothing
   * is deleted yet: every row of the subtree gets the same `deletedAt`, so `restore` brings back
   * exactly that set, and `purgeExpired` removes it for good after the retention period.
   * Attachments, comments, webhooks etc. stay in place while the node is in the trash.
   */
  async remove(id: number, actorId?: number): Promise<void> {
    // Remember what is being deleted (and where it lived) for subscribers.
    const doomed = await this.findById(id);
    if (!doomed) return;
    const doomedProjectId = await this.projectIdOf(doomed);
    const at = new Date();
    let descendants = 0;
    await this.nodeRepository.manager.transaction(async (m) => {
      const q = sqlRunner(m);
      const ids = await subtreeIds(q, [id], 'live');
      descendants = ids.length - 1;
      await markTrashed(q, ids, at, actorId ?? null);
    });
    const changes = {
      descendants: { from: descendants, to: 0 },
      parentId: { from: doomed.parentId ?? null, to: null },
    };
    this.announce('deleted', doomed, doomedProjectId, { actorId: actorId ?? null, changes });
  }

  /** These nodes as stored, those in the trash included (`deletedAt` set); missing ones are left out. */
  async findManyWithTrashed(ids: number[]): Promise<Node[]> {
    return ids.length ? this.nodeRepository.find({ where: { id: In(ids) }, withDeleted: true }) : [];
  }

  /** The live nodes below `id` (not itself). */
  async liveDescendantIds(id: number): Promise<number[]> {
    const ids = await subtreeIds(sqlRunner(this.nodeRepository.manager), [id], 'live');
    return ids.filter((x) => x !== id);
  }

  /** A trashed node (any user's), or null when it is missing or not in the trash. */
  async findTrashed(id: number): Promise<Node | null> {
    const node = await this.nodeRepository.findOne({ where: { id }, withDeleted: true });
    return node?.deletedAt ? node : null;
  }

  /**
   * Take a node out of the trash together with what was trashed with it. Its parent must be live
   * again (restore the parent first), or null when it was top level.
   */
  async restore(id: number, actorId?: number): Promise<Node> {
    const node = await this.findTrashed(id);
    if (!node) throw new NotFoundException();
    if (node.parentId != null && !(await this.nodeRepository.exists({ where: { id: node.parentId } }))) {
      throw new ConflictException('Restore the parent first');
    }
    await this.nodeRepository.manager.transaction(async (m) => {
      const q = sqlRunner(m);
      await unmarkTrashed(q, await subtreeIds(q, [id], node.deletedAt!));
    });
    const restored = await this.findById(id);
    if (!restored) throw new NotFoundException();
    this.announce('restored', restored, undefined, { actorId: actorId ?? null });
    return restored;
  }

  /** Delete a trashed node and what was trashed with it for good. */
  async purge(id: number): Promise<void> {
    const node = await this.findTrashed(id);
    if (!node) throw new NotFoundException();
    const ids = await subtreeIds(sqlRunner(this.nodeRepository.manager), [id], node.deletedAt!);
    await this.hardDelete(ids);
  }

  /** Delete everything that has been in the trash for longer than `days`; returns how many nodes. */
  async purgeExpired(days: number, now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const q = sqlRunner(this.nodeRepository.manager);
    let total = 0;
    for (;;) {
      const ids = await trashedBefore(q, cutoff, 1000);
      if (!ids.length) return total;
      await this.hardDelete(ids);
      total += ids.length;
    }
  }

  /**
   * Irreversibly delete the given nodes and everything hanging off them, in one transaction.
   * Rows without a foreign key to nodes are removed explicitly; attachment files are unlinked only
   * after the commit.
   */
  private async hardDelete(ids: number[]): Promise<void> {
    const files: string[] = [];
    await this.nodeRepository.manager.transaction(async (m) => {
      const q = sqlRunner(m);
      for (let i = 0; i < ids.length; i += CHUNK) {
        const part = ids.slice(i, i + CHUNK);
        const inList = marks(part.length);
        (await q<{ path: string }>(`SELECT path FROM attachments WHERE nodeId IN (${inList})`, part)).forEach((a) =>
          files.push(a.path),
        );
        await q(`DELETE FROM webhook WHERE projectId IN (${inList})`, part);
        await q(`DELETE FROM kanban_buckets WHERE projectId IN (${inList})`, part);
        for (const table of ['subscriptions', 'reactions']) {
          await q(`DELETE FROM ${table} WHERE entityType IN ('project','task') AND entityId IN (${inList})`, part);
        }
        await q(`DELETE FROM node_revisions WHERE nodeId IN (${inList})`, part);
        await deleteNodes(q, part);
      }
    });
    for (const f of files) {
      const abs = resolve(f);
      if (abs.startsWith(UPLOADS_DIR + '/') && existsSync(abs)) unlink(abs, () => undefined);
    }
  }

  async archive(id: number, actorId?: number): Promise<Node | null> {
    await this.nodeRepository.update(id, { isArchived: true });
    const node = await this.findById(id);
    if (node) {
      const changes = { isArchived: { from: false, to: true } };
      this.announce('updated', node, undefined, { actorId: actorId ?? null, changes });
    }
    return node;
  }

  async unarchive(id: number, actorId?: number): Promise<Node | null> {
    await this.nodeRepository.update(id, { isArchived: false });
    const node = await this.findById(id);
    if (node) {
      const changes = { isArchived: { from: true, to: false } };
      this.announce('updated', node, undefined, { actorId: actorId ?? null, changes });
    }
    return node;
  }

  async duplicate(id: number, userId: number): Promise<Node | null> {
    const original = await this.findById(id);
    if (!original) return null;
    const data = omit(original, 'id', 'createdAt', 'updatedAt', 'parent', 'children');
    const suffix = original.type === NodeType.PROJECT ? ' (copy)' : ' (copy)';
    const copy = await this.create(
      {
        ...data,
        name: original.name ? `${original.name}${suffix}` : undefined,
        title: original.title ? `${original.title}${suffix}` : undefined,
        ownerId: original.type === NodeType.PROJECT ? userId : original.ownerId,
        // The copy is made by the caller: keeping the original's author would credit them with it.
        createdBy: userId,
      },
      userId,
    );
    if (copy.type === NodeType.PROJECT) await this.copyBuckets(original.id, copy.id);
    // A checklist copy starts with the same items, all unticked.
    if (copy.isChecklist) {
      const m = this.nodeRepository.manager;
      await replaceChecklist(m, copy.id, await checklistTitles(m, original.id));
    }
    return copy;
  }

  /** Done/total items of the checklist tasks among `nodes` (for list counters). */
  async checklistCounts(nodes: Node[]): Promise<Map<number, ChecklistCount>> {
    return this.checklistCountsOf(this.nodeRepository.manager, nodes);
  }

  async getTaskStats(projectIds: number[]): Promise<Record<number, { total: number; done: number }>> {
    if (!projectIds.length) return {};
    const rows: { parentId: number; total: string; done: string }[] = await this.nodeRepository
      .createQueryBuilder('n')
      .select('n.parentId', 'parentId')
      .addSelect('COUNT(*)', 'total')
      .addSelect(`SUM(CASE WHEN n.status = 'done' THEN 1 ELSE 0 END)`, 'done')
      .where('n.type = :t', { t: NodeType.TASK })
      .andWhere('n.parentId IN (:...ids)', { ids: projectIds })
      .groupBy('n.parentId')
      .getRawMany();

    const result: Record<number, { total: number; done: number }> = {};
    for (const row of rows) {
      result[Number(row.parentId)] = {
        total: Number(row.total),
        done: Number(row.done),
      };
    }
    return result;
  }
}
