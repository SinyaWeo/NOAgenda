import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository, SelectQueryBuilder } from 'typeorm';
import { diffFields, fullOldTexts, type FieldChanges } from '../../common/diff-fields';
import { omit } from '../../common/omit';
import { tokenLimitOf } from '../../common/request-context';
import { chunks, marks, sqlRunner, type SqlRunner } from '../../common/sql';
import { inTransaction } from '../../common/transaction';
import { existsSync, unlink } from 'fs';
import { resolve } from 'path';
import { Node, NodeType, NodeStatus } from './node.entity';
import { DomainEvents } from '../../common/domain-events';
import {
  datedNodesBelow,
  deleteNodes,
  holdAncestors,
  holdLive,
  lockLive,
  lockTrashed,
  lockTrashedBefore,
  ownedSubtree,
  doneTaskIdsBelow,
  markTrashed,
  moveToTop,
  projectDeadlineChain,
  projectIdsOf,
  relativeReminders,
  reopen,
  subtreeIds,
  trashedBefore,
  unmarkTrashed,
  IN_TOKEN_REACH_SQL,
  VISIBLE_TO_USER_SQL,
  TASKS_IN_PROJECT_SQL,
  VISIBLE_UNARCHIVED_SQL,
} from './node-sql';
import { isOnTime, isRecurring, recurrenceOnCompletion, seriesFields } from './node-recurrence';
import { fromZoned, safeTimeZone, shiftByDays, toZoned } from '../../common/zoned-time';
import {
  clockAsUtc,
  dayOf,
  daysBeforeAt,
  parseDate,
  startsAfterDue,
  toWholeDay,
  wholeDay,
} from '../../common/whole-day';
import { earliestDeadline, exceedsDeadline, type Deadline } from '../../common/deadline';
import { KanbanBucket } from '../kanban-bucket/kanban-bucket.entity';
import { TaskAssignee } from '../task-assignee/task-assignee.entity';
import { TaskLabel } from '../task-label/task-label.entity';
import { Translator } from '../../i18n/translator.service';
import {
  checklistCounts,
  checklistSnapshot,
  checklistTitles,
  CHECKLIST_TOO_LONG,
  itemsToText,
  linesToItems,
  MAX_TEXT_BYTES,
  ONLY_TASKS_CHECKLIST,
  replaceChecklist,
  untickChecklists,
  type ChecklistCount,
  type ChecklistSwitch,
  type KeptItem,
} from './node-checklist';

/** The statuses every project keeps a Kanban bucket for, in board order. */
export const BUCKET_STATUSES = [NodeStatus.OPEN, NodeStatus.IN_PROGRESS, NodeStatus.DONE] as const;
export const UNKNOWN_BUCKET = 'Unknown kanban bucket';
export const BUCKET_STATUS_MISMATCH = 'The status does not match the kanban bucket';

/** The deadline a node lives under: the strictest due date of its project and the projects above it. */
export type ProjectDeadline = Deadline & { projectId: number };

export const START_AFTER_DUE = 'A task cannot start after it is due';
export const SUBPROJECT_AFTER_PARENT = 'A subproject cannot be due after a project above it';
/** "Due after the project deadline: N tasks, M subprojects" (the frontend matches this shape). */
export function dueAfterDeadlineMessage(tasks: number, subprojects: number): string {
  return `Due after the project deadline: ${tasks} tasks, ${subprojects} subprojects`;
}

/** What completing one cycle of a repeating task undid or added, so an agent's completion can be taken back. */
interface CompletedCycle {
  completionId: number;
  /** The zone the series was counted in: putting the old date back by hand would make it that of whoever does. */
  repeatZone: string | null;
  /** Subtasks and checklist items the new cycle opened again. */
  subtasks: number[];
  items: number[];
}

/** Which archived nodes a list shows (see `NodeFilter.archived`). */
export type ArchiveScope = 'hide' | 'include' | 'only';

/** What `findRefs` gives of a node. */
export type NodeRef = Pick<Node, 'id' | 'name' | 'title' | 'parentId'>;

export interface NodeFilter {
  /** Whose view it is: nothing is ever listed without the access check. */
  userId: number;
  type?: NodeType;
  parentId?: number | null;
  /** Tasks of this project and their subtasks at any depth (`parentId`: only what sits directly in it). */
  inProject?: number;
  status?: NodeStatus;
  /** Every word of it, in the title or the description. */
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
  /** Only tasks past due at `now`; whole-day ones before `today` in the user's zone (`overdueBounds`). */
  overdue?: { now: Date; today: Date };
  /** Only nodes in this user's Inbox (created by them and not sorted yet). */
  inboxOf?: number;
}

const UPLOADS_DIR = resolve(process.cwd(), 'uploads');
const MAX_TREE_DEPTH = 64;
/** Safety ceiling for lists that did not ask for a page size; the app asks for tasks page by page (`apiGetAll`). */
const MAX_LIST = 1000;
const MAX_PROJECTS = 10_000;
/** Longest description in a list: a thousand full ones would take tens of megabytes. One item comes with all of it. */
export const LIST_DESCRIPTION = 500;

/** Most words of a search that count; each one is looked for in every candidate. */
const MAX_SEARCH_WORDS = 10;
/** The words of a search, each once. */
function searchWords(text = ''): string[] {
  return [...new Set(text.split(/\s+/).filter(Boolean))].slice(0, MAX_SEARCH_WORDS);
}
/** Text to look for with LIKE, taken literally. */
const likeText = (text: string) => text.replace(/[\\%_]/g, (c) => '\\' + c);

/** The date fields of a change, as far as it has them. */
function pickDates(data: Partial<Node>): Partial<Node> {
  const keys = ['dueDate', 'startDate', 'repeatUntil'] as const;
  return Object.fromEntries(keys.filter((k) => data[k] !== undefined).map((k) => [k, data[k]]));
}

/** A move or a new status may have taken a task out of its board column: part of the change, so an undo can put it back. */
function leftColumn(before: Pick<Node, 'bucketId'>, after: Pick<Node, 'bucketId'>): FieldChanges {
  return before.bucketId != null && after.bucketId === null ? { bucketId: { from: before.bucketId, to: null } } : {};
}

const COPY_SUFFIX = ' (copy)';
const MAX_NAME = 255;
/** The name of a copy, cut so that it still fits. */
function copyName(name: string): string {
  const kept = name.slice(0, MAX_NAME - COPY_SUFFIX.length).replace(/[\ud800-\udbff]$/, '');
  return `${kept.trimEnd()}${COPY_SUFFIX}`;
}

const lines = (text?: string | null) => (text ?? '').replace(/\r\n?/g, '\n');

/**
 * 409 when somebody changed the description since `was`, the text this edit started from: the later save must not
 * replace theirs unseen. The answer carries the text it has now. Call it with the row locked.
 */
function assertSameText(now: Node, change: Partial<Node>, was: string | undefined): void {
  if (was === undefined || change.description === undefined) return;
  const current = lines(now.description);
  if (current === lines(was) || current === lines(change.description)) return;
  throw new ConflictException({
    statusCode: 409,
    code: 'TEXT_CHANGED',
    message: 'Somebody else changed this text in the meantime',
    current: now.description ?? '',
  });
}

@Injectable()
export class NodeService {
  constructor(
    @InjectRepository(Node)
    private readonly nodeRepository: Repository<Node>,
    private readonly events: DomainEvents,
    private readonly translator: Translator,
  ) {}

  async findAll(filter: NodeFilter): Promise<Node[]> {
    return this.listed(await this.listQuery(filter));
  }

  /** `findAll` for whoever needs only ids, names and the tree: everything else stays in the database. */
  async findRefs(filter: NodeFilter): Promise<NodeRef[]> {
    const qb = await this.listQuery(filter);
    return qb.select(['node.id', 'node.name', 'node.title', 'node.parentId']).getMany();
  }

  /** How many nodes a list with this filter has in all, whatever page it asks for. */
  async count(filter: NodeFilter): Promise<number> {
    return (await this.matching(filter)).getCount();
  }

  /** Titles of the given nodes, for naming the parent of a subtask the user can see. */
  async titlesOf(ids: number[]): Promise<Map<number, string>> {
    const out = new Map<number, string>();
    for (const part of chunks([...new Set(ids)])) {
      const rows = await this.nodeRepository.find({ where: { id: In(part) }, select: { id: true, title: true } });
      for (const r of rows) out.set(r.id, r.title ?? '');
    }
    return out;
  }

  /** The nodes a filter matches among what the user can see, in no order. */
  private async matching(filter: NodeFilter): Promise<SelectQueryBuilder<Node>> {
    const qb = this.nodeRepository.createQueryBuilder('node');

    if (filter.type) {
      qb.andWhere('node.type = :type', { type: filter.type });
    }

    // Same rules as NodeAccessService.level(): a node is visible when it sits at or
    // below a project the user owns or was granted (directly or via a team), or
    // below a personal top-level task they created or are assigned to. Any depth; cycle-safe (UNION).
    const archived = filter.archived ?? 'hide';
    const hideBelow = archived === 'hide' && filter.parentId == null && filter.inProject === undefined;
    qb.andWhere(hideBelow ? VISIBLE_UNARCHIVED_SQL : VISIBLE_TO_USER_SQL, { uid: filter.userId });
    if (archived === 'only') qb.andWhere('node.isArchived = true');
    else if (archived === 'hide' && !hideBelow) qb.andWhere('node.isArchived = false');
    const token = tokenLimitOf(filter.userId);
    if (token) {
      const { projects, personal } = token.limit;
      // An empty list is not valid SQL, and no node has the id 0.
      qb.andWhere(IN_TOKEN_REACH_SQL, { tokenProjects: [0, ...projects.keys()], tokenPersonal: personal ? 1 : 0 });
    }

    if (filter.parentId !== undefined) {
      if (filter.parentId === null) {
        qb.andWhere('node.parentId IS NULL');
      } else {
        qb.andWhere('node.parentId = :parentId', { parentId: filter.parentId });
      }
    }

    if (filter.inProject !== undefined) {
      qb.andWhere(TASKS_IN_PROJECT_SQL, {
        inProject: filter.inProject,
        withArchived: archived === 'hide' ? 0 : 1,
      });
    }

    if (filter.status) {
      // A task nobody has given a status yet is open: that is how every list shows it.
      const or = filter.status === NodeStatus.OPEN ? " OR (node.status IS NULL AND node.type = 'task')" : '';
      qb.andWhere(`(node.status = :status${or})`, { status: filter.status });
    }
    if (filter.excludeDone) qb.andWhere("(node.status IS NULL OR node.status != 'done')");
    if (filter.recurringOnly) qb.andWhere('node.repeatAfter > 0');
    if (filter.inboxOf !== undefined) {
      qb.andWhere('node.inbox = true AND node.createdBy = :inboxOf', { inboxOf: filter.inboxOf });
    }
    if (filter.priority !== undefined) {
      // No priority is stored as 0 or as nothing.
      const or = filter.priority === 0 ? ' OR node.priority IS NULL' : '';
      qb.andWhere(`(node.priority = :priority${or})`, { priority: filter.priority });
    }
    if (filter.dueBefore || filter.dueAfter) {
      // Whole days are compared by the user's calendar, timed dates by the instant.
      const zone = await this.userTimeZone(filter.userId);
      if (filter.dueBefore) {
        qb.andWhere(
          `(node.dueDate <= IF(node.dueHasTime, :dueBefore, :dueBeforeDay)${filter.includeUndated ? ' OR node.dueDate IS NULL' : ''})`,
          { dueBefore: filter.dueBefore, dueBeforeDay: clockAsUtc(filter.dueBefore, zone) },
        );
      }
      if (filter.dueAfter) {
        qb.andWhere('node.dueDate >= IF(node.dueHasTime, :dueAfter, :dueAfterDay)', {
          dueAfter: filter.dueAfter,
          dueAfterDay: clockAsUtc(filter.dueAfter, zone),
        });
      }
    }
    if (filter.overdue) {
      qb.andWhere('node.dueDate < IF(node.dueHasTime, :odNow, :odToday)', {
        odNow: filter.overdue.now,
        odToday: filter.overdue.today,
      });
    }

    searchWords(filter.search).forEach((word, i) => {
      qb.andWhere(`(node.name LIKE :word${i} OR node.title LIKE :word${i} OR node.description LIKE :word${i})`, {
        [`word${i}`]: `%${likeText(word)}%`,
      });
    });
    return qb;
  }

  /** The list query over `node` for a filter: what the user can see, sorted, one page of it. */
  private async listQuery(filter: NodeFilter): Promise<SelectQueryBuilder<Node>> {
    const qb = await this.matching(filter);
    const sortField =
      filter.sort === 'title'
        ? 'node.title'
        : filter.sort === 'name'
          ? 'node.name'
          : filter.sort === 'priority'
            ? // None (NULL or 0) comes last both ways.
              filter.order === 'DESC'
              ? 'node.priority'
              : 'COALESCE(NULLIF(node.priority, 0), 99)'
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
    if (filter.sort === 'relevance' && filter.search) this.orderByRelevance(qb, filter.search);
    else qb.orderBy(sortField, sortOrder);
    qb.addOrderBy('node.createdAt', 'DESC').addOrderBy('node.id', 'DESC');

    // Always bounded: an explicit limit is honoured, otherwise a generous safety ceiling.
    const limit = filter.limit ?? (filter.type === NodeType.PROJECT ? MAX_PROJECTS : MAX_LIST);
    const page = filter.limit ? (filter.page ?? 1) : 1;
    return qb.skip((page - 1) * limit).take(limit);
  }

  /**
   * What the user most likely looks for first: the very title, one that starts with the text, one with a word that
   * does, one that contains it, one with all its words, and last what only the description mentions. Done tasks
   * come after the others of the same rank, then the latest change counts.
   */
  private orderByRelevance(qb: SelectQueryBuilder<Node>, search: string): void {
    const words = searchWords(search);
    const text = likeText(words.join(' '));
    const title = "COALESCE(node.title, node.name, '')";
    const allWords = words.map((_, i) => `${title} LIKE :word${i}`).join(' AND ');
    qb.orderBy(
      `CASE WHEN ${title} LIKE :isText THEN 0 WHEN ${title} LIKE :startsText THEN 1 WHEN ${title} LIKE :wordText THEN 2
        WHEN ${title} LIKE :hasText THEN 3 WHEN ${allWords} THEN 4 ELSE 5 END`,
      'ASC',
    )
      .addOrderBy("CASE WHEN node.status = 'done' THEN 1 ELSE 0 END", 'ASC')
      .addOrderBy('node.updatedAt', 'DESC')
      .setParameters({ isText: text, startsText: `${text}%`, wordText: `% ${text}%`, hasText: `%${text}%` });
  }

  /** Runs a list query over `node` with descriptions cut to LIST_DESCRIPTION, already in the database. */
  private async listed(qb: SelectQueryBuilder<Node>): Promise<Node[]> {
    const fields = this.nodeRepository.metadata.columns.map((c) => c.propertyName);
    qb.select(fields.filter((f) => f !== 'description').map((f) => `node.${f}`));
    qb.addSelect(`LEFT(node.description, ${LIST_DESCRIPTION + 1})`, 'listDescription');
    const { entities: nodes, raw } = await qb.getRawAndEntities<{ node_id: number; listDescription: string | null }>();
    const descriptions = new Map(raw.map((r) => [Number(r.node_id), r.listDescription]));
    for (const n of nodes) {
      Object.assign(n, { description: descriptions.get(n.id) ?? null });
      if (!n.description || n.description.length <= LIST_DESCRIPTION) continue;
      n.description = `${n.description
        .slice(0, LIST_DESCRIPTION)
        .replace(/[\ud800-\udbff]$/, '')
        .trimEnd()}…`;
      n.descriptionShortened = true;
    }
    return nodes;
  }

  /**
   * The whole node. A task comes with its parent and its subtasks (as in a list, `listed`); a project without its
   * children: there may be thousands, and whoever shows them asks for a list.
   */
  async findById(id: number): Promise<Node | null> {
    const node = await this.nodeRepository.findOne({ where: { id }, relations: { parent: true } });
    if (node && node.type !== NodeType.PROJECT) {
      const children = this.nodeRepository.createQueryBuilder('node').where('node.parentId = :id', { id });
      node.children = await this.listed(children);
    }
    // A project's parent row is never returned, only `parentId`: a grant on a subproject does not let anyone read
    // the project above it. (A task's parent is the project or task it sits in, which its reader can read.)
    if (node?.type === NodeType.PROJECT) delete node.parent;
    if (node?.children) node.children = node.children.filter((c) => c.type !== NodeType.IDEA);
    return node;
  }

  /** Ideas hanging under a node are private to their creator, so they are never part of a node's children. */
  async findChildren(parentId: number): Promise<Node[]> {
    return this.childrenOf([parentId], false);
  }

  /** The children of all these nodes in one query, in order; `full`: with whole descriptions, for a copy. */
  private childrenOf(parentIds: number[], full: boolean): Promise<Node[]> {
    // Archived children are shown only on the Archive page (their own subtree comes with them when opened).
    const qb = this.nodeRepository
      .createQueryBuilder('node')
      .where('node.parentId IN (:...parentIds)', { parentIds })
      .andWhere('node.type != :idea AND node.isArchived = false', { idea: NodeType.IDEA })
      .orderBy('node.position', 'ASC')
      .addOrderBy('node.createdAt', 'DESC')
      .addOrderBy('node.id', 'DESC');
    return full ? qb.getMany() : this.listed(qb);
  }

  /** Load the whole tree of a node. Descriptions below it are cut as in a list, unless `full` (a copy needs them). */
  async findTree(rootId: number, { full = false } = {}): Promise<Node | null> {
    const root = await this.findById(rootId);
    if (!root) return null;
    // Level by level, one query each. Depth- and cycle-safe: each node is visited once, nesting is capped.
    root.children = [];
    const seen = new Set<number>([rootId]);
    let level = new Map<number, Node>([[rootId, root]]);
    for (let depth = 0; level.size && depth < MAX_TREE_DEPTH; depth++) {
      const next = new Map<number, Node>();
      for (const part of chunks([...level.keys()])) {
        for (const child of await this.childrenOf(part, full)) {
          if (seen.has(child.id)) continue;
          seen.add(child.id);
          child.children = [];
          level.get(child.parentId as number)?.children?.push(child);
          next.set(child.id, child);
        }
      }
      level = next;
    }
    return root;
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
      /** What was written, when `before` is given: the version history keeps it. */
      saved?: Partial<Node>;
      undo?: Record<string, unknown>;
      /** The project it was in before, when it may have moved. */
      fromProjectId?: number;
    } = {},
  ) {
    const isProject = node.type === NodeType.PROJECT;
    const isIdea = node.type === NodeType.IDEA;
    // Children and parent are relations, not the node's own fields.
    const data = omit(node, 'parent', 'children');
    const texts = audit.before && audit.changes ? fullOldTexts(audit.before, audit.changes as FieldChanges) : undefined;
    // The full old texts an update shortened in `changes`, so undo can put them back exactly.
    const undo = texts ? { ...audit.undo, before: texts } : audit.undo;
    const before = audit.before as Partial<Node> | undefined;
    const saved = audit.saved;
    const written = before &&
      saved && {
        before: { title: before.title, description: before.description },
        after: {
          title: saved.title !== undefined ? saved.title : before.title,
          description: saved.description !== undefined ? saved.description : before.description,
        },
      };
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
      ...(!isProject && audit.fromProjectId !== undefined ? { fromProjectId: audit.fromProjectId } : {}),
      ...(undo && Object.keys(undo).length ? { undo } : {}),
      ...(written ? { texts: written } : {}),
    });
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

  /** Who owns a live project; null: nobody, or there is no such project. */
  async projectOwner(projectId: number): Promise<number | null> {
    const row = await this.nodeRepository.findOne({ where: { id: projectId }, select: { id: true, ownerId: true } });
    return row?.ownerId ?? null;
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

  /** For a copy made in one transaction (a template): may subprojects due then be placed under `parentId`? */
  async assertSubprojectsFit(
    m: EntityManager,
    parentId: number,
    dues: { dueDate: Date; dueHasTime: boolean }[],
    timeZone: string,
  ): Promise<void> {
    const above = dues.length ? (await this.projectDeadlines([parentId], timeZone, m)).get(parentId) : undefined;
    if (above && dues.some((d) => exceedsDeadline(d.dueDate, d.dueHasTime, above, timeZone)))
      throw new BadRequestException(SUBPROJECT_AFTER_PARENT);
  }

  /** `fill`: `input` is a copy of an existing node, taken as it is, and this adds what belongs to it. */
  async create(
    input: Partial<Node>,
    actorId?: number,
    fill?: (m: EntityManager, node: Node) => Promise<void>,
  ): Promise<Node> {
    const copy = !!fill;
    let data = { ...input };
    if (!copy && this.touchesSchedule(data)) data = this.wholeDays(null, data, await this.userTimeZone(actorId));
    if (!copy && data.type === NodeType.TASK && (data.dueDate || data.repeatAfter)) {
      const timeZone = await this.userTimeZone(actorId);
      this.assertDateOrder(null, data, timeZone);
      Object.assign(data, seriesFields(null, data, timeZone));
    }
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
    const row = this.applyTimeFlags(null, await this.applyBucketRules(null, data));
    const saved = await inTransaction(this.nodeRepository.manager, async (m) => {
      // The parent may have been deleted since the caller checked it: nothing may appear below a trashed node.
      if (row.parentId != null && !(await holdLive(sqlRunner(m), row.parentId))) throw new NotFoundException();
      const repo = m.getRepository(Node);
      const node = await repo.save(repo.create(row));
      if (node.type === NodeType.PROJECT) await this.seedBuckets(m, node.id, actorId ?? node.ownerId);
      await fill?.(m, node);
      return node;
    });
    this.announce('created', saved, undefined, { actorId: actorId ?? null });
    return saved;
  }

  /** A new project starts with one Kanban bucket per status, titled in the creator's saved language. */
  private async seedBuckets(m: EntityManager, projectId: number, userId?: number | null): Promise<void> {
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
  private async copyBuckets(m: EntityManager, fromId: number, toId: number): Promise<void> {
    const repo = m.getRepository(KanbanBucket);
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
      for (const part of chunks(ids)) {
        const qb = m
          .createQueryBuilder()
          .update(Node)
          .set({ bucketId: null })
          .where({ id: In(part) })
          .andWhere('bucketId IS NOT NULL');
        if (projectId !== null) {
          qb.andWhere('bucketId NOT IN (SELECT b.id FROM kanban_buckets b WHERE b.projectId = :projectId)', {
            projectId,
          });
        }
        await qb.execute();
      }
    }
  }

  /** Tasks whose status no longer matches their bucket's leave it (they show in the first bucket of their status). */
  private async releaseMismatchedBuckets(m: EntityManager, ids: number[]): Promise<void> {
    for (const part of chunks(ids)) {
      await m
        .createQueryBuilder()
        .update(Node)
        .set({ bucketId: null })
        .where({ id: In(part) })
        .andWhere('bucketId IS NOT NULL')
        .andWhere('(status IS NULL OR status <> (SELECT b.status FROM kanban_buckets b WHERE b.id = bucketId))')
        .execute();
    }
  }

  /** A task cannot start after it is due; checked when a change moves either date (older tasks may break it). */
  private assertDateOrder(existing: Node | null, data: Partial<Node>, timeZone: string): void {
    if ((existing?.type ?? data.type) !== NodeType.TASK) return;
    const pick = <K extends 'startDate' | 'dueDate' | 'startHasTime' | 'dueHasTime'>(key: K) =>
      data[key] !== undefined ? data[key] : existing?.[key];
    const time = (d: unknown) => (d ? new Date(d as Date).getTime() : null);
    const start = pick('startDate');
    const due = pick('dueDate');
    if (!start || !due) return;
    const startHasTime = !!pick('startHasTime');
    const dueHasTime = !!pick('dueHasTime');
    const same =
      existing &&
      time(start) === time(existing.startDate) &&
      time(due) === time(existing.dueDate) &&
      startHasTime === !!existing.startHasTime &&
      dueHasTime === !!existing.dueHasTime;
    if (same) return;
    const wrong = startsAfterDue(
      { date: new Date(start), hasTime: startHasTime },
      { date: new Date(due), hasTime: dueHasTime },
      timeZone,
    );
    if (wrong) throw new BadRequestException(START_AFTER_DUE);
  }

  /** Does `data` touch the dates or the repeat rule (what `assertDateOrder` and `seriesFields` look at)? */
  private touchesSchedule(data: Partial<Node>): boolean {
    return (
      ['startDate', 'dueDate', 'startHasTime', 'dueHasTime', 'repeatAfter', 'repeatMode', 'repeatUntil'] as const
    ).some((key) => data[key] !== undefined);
  }

  /**
   * Completing a repeating task does not leave it done: it starts its next cycle (open again, no
   * progress, subtasks unticked unless the task opts out, dates and reminders moved on) until its series ends. Every completion
   * of a repeating task is kept in its history. Everything else is a plain update.
   * `actorId` is who saves it: a date they set is counted in their time zone.
   * `cycleDue`: the due date of the cycle being completed (null: it had none), as the caller saw it. Asking again
   * for a cycle that is already completed changes nothing, so a repeated request cannot complete the next one too.
   */
  async update(
    id: number,
    input: Partial<Node>,
    actorId?: number,
    cycleDue?: Date | null,
    descriptionWas?: string,
  ): Promise<Node | null> {
    const manager = this.nodeRepository.manager;
    const existing = await this.nodeRepository.findOne({ where: { id } });
    const left = input.parentId !== undefined ? await this.projectIdsOf([id]) : null;
    // Dropping a task into a bucket sets its status first, so a "done" bucket completes a repeating task too.
    let data = this.applyTimeFlags(existing, await this.applyBucketRules(existing, input));
    if (existing && this.touchesSchedule(data)) {
      const timeZone = await this.timeZoneOf(manager, actorId);
      data = this.wholeDays(existing, data, timeZone);
      if (existing.type === NodeType.TASK) {
        this.assertDateOrder(existing, data, timeZone);
        Object.assign(data, seriesFields(existing, data, timeZone));
      }
    }
    if (existing) this.assertCanSwitch(existing, data);
    if (existing?.type === NodeType.PROJECT && this.touchesDeadline(existing, data)) {
      await this.assertProjectDeadline(
        manager,
        {
          id,
          parentId: data.parentId !== undefined ? data.parentId : existing.parentId,
          dueDate: data.dueDate !== undefined ? data.dueDate : existing.dueDate,
          dueHasTime: data.dueHasTime !== undefined ? data.dueHasTime : existing.dueHasTime,
        },
        await this.timeZoneOf(manager, actorId),
        true,
      );
    }

    const moves = !!existing && data.parentId !== undefined && (data.parentId ?? null) !== (existing.parentId ?? null);
    let before = existing;
    let change: Partial<Node>;
    let cycle: CompletedCycle | null = null;
    /** The items a switch to text replaced. */
    let items: KeptItem[] = [];
    if (existing && this.completesRepeatingTask(existing, data)) {
      // One completion at a time: the next cycle is worked out from the row as it is once it is locked.
      let seenDue = cycleDue !== undefined ? cycleDue : (existing.dueDate ?? null);
      if (seenDue && !existing.dueHasTime) seenDue = toWholeDay(seenDue, await this.timeZoneOf(manager, actorId));
      const wanted = data;
      const result = await inTransaction(manager, async (m) => {
        if (moves) await this.holdPlace(m, [id], wanted.parentId ?? null);
        const locked = await m.getRepository(Node).findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
        if (!locked) return null;
        assertSameText(locked, input, descriptionWas);
        const { data, checklist } = await this.checklistSwitch(m, locked, wanted);
        const items = checklist?.before ?? [];
        if (await this.alreadyCompleted(m, locked, seenDue)) {
          const rest = omit(data, 'status', 'bucketId', 'percentDone');
          await this.writeUpdate(m, locked, rest, checklist);
          return { before: locked, change: rest, cycle: null, items };
        }
        const timeZone = await this.timeZoneOf(m, actorId);
        // The project deadline ends the series like `repeatUntil` would (nothing is stored: a later deadline lets it go on).
        const deadline = (await this.deadlinesOf([id], timeZone, m)).get(id) ?? null;
        const recurrence = recurrenceOnCompletion(locked, data, new Date(), timeZone, deadline);
        const { shiftDays, ...next } = recurrence ?? { ...data, shiftDays: null };
        const written = await this.writeUpdate(m, locked, next, checklist);
        if (!this.completesRepeatingTask(locked, data)) return { before: locked, change: written, cycle: null, items };
        const counts = await this.checklistCountsOf(m, [{ ...locked, ...written } as Node]);
        const completionId = await this.recordCompletion(m, locked, data, timeZone, actorId, counts.get(id));
        const done: CompletedCycle = { completionId, repeatZone: locked.repeatZone ?? null, subtasks: [], items: [] };
        if (recurrence) {
          await this.shiftReminders(m, id, shiftDays, recurrence.repeatZone ?? timeZone);
          if (this.resetsSubtasks(locked, data)) {
            done.subtasks = await this.reopenSubtasks(m, id);
            if (locked.isChecklist) done.items = (await untickChecklists(m, [id])).get(id) ?? [];
          }
          // Those set relative to the due date follow it.
          await this.realignRelativeReminders(m, [id]);
        }
        return { before: locked, change: written, cycle: done, items };
      });
      if (!result) return null;
      ({ before, change, cycle, items } = result);
      // A repeated tick changed nothing: nothing to announce.
      if (!Object.keys(change).length) return this.findById(id);
    } else if (
      existing &&
      (moves || data.isChecklist !== undefined || (descriptionWas !== undefined && input.description !== undefined))
    ) {
      const wanted = data;
      const result = await inTransaction(manager, async (m) => {
        if (moves) await this.holdPlace(m, [id], wanted.parentId ?? null);
        const locked = await m.getRepository(Node).findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
        if (!locked) return null;
        assertSameText(locked, input, descriptionWas);
        const { data, checklist } = await this.checklistSwitch(m, locked, wanted);
        return {
          before: locked,
          change: await this.writeUpdate(m, locked, data, checklist),
          items: checklist?.before ?? [],
        };
      });
      if (!result) return null;
      ({ before, change, items } = result);
    } else {
      change = await this.writeUpdate(manager, existing, data, null);
    }

    const node = await this.findById(id);
    if (node) {
      this.announce('updated', node, undefined, {
        actorId: actorId ?? null,
        changes: before ? { ...diffFields(before, change), ...leftColumn(before, node) } : {},
        before: before ?? undefined,
        saved: change,
        fromProjectId: left?.get(id),
        undo: { ...(cycle ? { cycle } : {}), ...(items.length ? { checklist: items } : {}) },
      });
    }
    return node;
  }

  /**
   * Keep the place `ids` are being moved to as it is until the transaction ends: the new parent and everything above it
   * must be live, and none of the moved nodes. Checked here under locks as well as by `NodeAccessService.assertNoCycle`,
   * because of two moves at the same moment, each fine on its own, one would make the other a loop.
   */
  private async holdPlace(m: EntityManager, ids: number[], parentId: number | null): Promise<void> {
    const q = sqlRunner(m);
    await lockLive(q, ids);
    if (parentId === null) return;
    const above = await holdAncestors(q, Number(parentId));
    if (!above) throw new NotFoundException();
    if (above.some((a) => ids.includes(a)))
      throw new BadRequestException('A node cannot be moved under its own descendant');
    if (above.length > MAX_TREE_DEPTH) throw new BadRequestException('Invalid or too deeply nested parent');
  }

  /** Save a change and what follows from it (Inbox, buckets, checklist, relative reminders). Returns what was saved. */
  private async writeUpdate(
    m: EntityManager,
    existing: Node | null,
    data: Partial<Node>,
    checklist: ChecklistSwitch | null,
  ): Promise<Partial<Node>> {
    if (!Object.keys(data).length || !existing) return data;
    const { id } = existing;
    // Moving it under a project or task, or completing it, sorts it out of the creator's Inbox.
    const sorted =
      existing.inbox &&
      ((data.parentId != null && data.parentId !== existing.parentId) ||
        data.status === NodeStatus.DONE ||
        data.repeatAnchor != null);
    const change = sorted ? { ...data, inbox: false } : data;
    const repo = m === this.nodeRepository.manager ? this.nodeRepository : m.getRepository(Node);
    await repo.update(id, change);
    if (checklist) await replaceChecklist(m, id, checklist.items);
    if (change.status !== undefined) await this.releaseMismatchedBuckets(m, [id]);
    if (change.parentId !== undefined && change.parentId !== existing.parentId) {
      await this.releaseForeignSubtreeBuckets(m, [id]);
    }
    // A new cycle realigns them itself, after its fixed reminders have moved.
    if (change.dueDate !== undefined && change.repeatAnchor == null) await this.realignRelativeReminders(m, [id]);
    return change;
  }

  /** Has the cycle that was due on `seenDue` been completed already, so that the task has moved on since? */
  private async alreadyCompleted(m: EntityManager, task: Node, seenDue: Date | null): Promise<boolean> {
    const time = (d: Date | null | undefined) => (d ? Math.floor(new Date(d).getTime() / 1000) : null);
    if (time(task.dueDate) === time(seenDue)) return false;
    const rows: unknown[] = await m.query(
      'SELECT id FROM task_completions WHERE nodeId = ? AND dueDate <=> ? LIMIT 1',
      [task.id, seenDue],
    );
    return rows.length > 0;
  }

  /** Only tasks can be checklists. A mode the node has already is no change, and is dropped from `data`. */
  private assertCanSwitch(existing: Node, data: Partial<Node>): void {
    if (existing.type !== NodeType.TASK && data.isChecklist) throw new BadRequestException(ONLY_TASKS_CHECKLIST);
    if (data.isChecklist !== undefined && !!data.isChecklist === !!existing.isChecklist) delete data.isChecklist;
  }

  /**
   * When `wanted` switches a task between text and checklist mode: the items it ends up with (none when going back to
   * text), and the change with the description that goes with it (cleared, or the items as lines). `checklist` null: no
   * switch. Call it with the task's row locked: adding an item locks it too, so none is lost on the way.
   */
  private async checklistSwitch(
    m: EntityManager,
    existing: Node,
    wanted: Partial<Node>,
  ): Promise<{ data: Partial<Node>; checklist: ChecklistSwitch | null }> {
    const data = { ...wanted };
    this.assertCanSwitch(existing, data);
    if (data.isChecklist === undefined) return { data, checklist: null };
    const description = data.description !== undefined ? data.description : existing.description;
    if (data.isChecklist) {
      data.description = '';
      return { data, checklist: { items: linesToItems(description), before: [] } };
    }
    const before = await checklistSnapshot(m, existing.id);
    data.description = itemsToText(
      description,
      before.map((i) => i.title),
    );
    if (Buffer.byteLength(data.description) > MAX_TEXT_BYTES) throw new BadRequestException(CHECKLIST_TOO_LONG);
    return { data, checklist: { items: [], before } };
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

  /** What "overdue" means right now for this user: past `now`, or for a whole-day task, a day before their today. */
  async overdueBounds(userId?: number, now = new Date()): Promise<{ now: Date; today: Date }> {
    return { now, today: wholeDay(toZoned(now, await this.userTimeZone(userId))) };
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

  /**
   * Dates without a time of day as they are stored: a calendar day, whatever instant the client sent for it
   * (`toWholeDay`, in the sender's zone). A flag changed on its own turns the date there is into a day, or a day into
   * its noon in that zone. `repeatUntil` is always a day.
   */
  private wholeDays(existing: Node | null, data: Partial<Node>, timeZone: string): Partial<Node> {
    const out = { ...data };
    for (const [date, flag] of [
      ['dueDate', 'dueHasTime'],
      ['startDate', 'startHasTime'],
    ] as const) {
      const had = !!existing?.[flag];
      const timed = out[flag] !== undefined ? !!out[flag] : had;
      const value = out[date];
      if (value) out[date] = timed ? parseDate(value) : toWholeDay(value, timeZone);
      else if (value === undefined && existing?.[date] && timed !== had) {
        const old = new Date(existing[date]);
        const noon = { hour: 12, minute: 0, second: 0, ms: 0 };
        out[date] = timed
          ? fromZoned({ ...dayOf(old, false, timeZone), ...noon }, timeZone)
          : wholeDay(toZoned(old, timeZone));
      }
    }
    if (out.repeatUntil) out.repeatUntil = toWholeDay(out.repeatUntil, timeZone);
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
    timeZone: string,
    actorId?: number,
    items?: ChecklistCount,
  ): Promise<number> {
    const due = change.dueDate !== undefined ? change.dueDate : task.dueDate;
    const dueHasTime = !!due && !!(change.dueHasTime ?? task.dueHasTime);
    const now = new Date();
    const onTime = isOnTime(
      {
        dueDate: due,
        dueHasTime,
        repeatZone: change.repeatZone ?? task.repeatZone,
      },
      now,
      timeZone,
    );
    const result: { insertId?: number } = await m.query(
      'INSERT INTO task_completions (nodeId, completedAt, completedBy, dueDate, dueHasTime, onTime, itemsDone, itemsTotal) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [task.id, now, actorId ?? null, due ?? null, dueHasTime, onTime, items?.done ?? null, items?.total ?? null],
    );
    return Number(result.insertId ?? 0);
  }

  /** A new cycle starts with a clean slate: done subtasks (at any depth) are open again. Callers check `resetsSubtasks`. */
  private async reopenSubtasks(m: EntityManager, parentId: number): Promise<number[]> {
    const q = sqlRunner(m);
    const ids = await doneTaskIdsBelow(q, [parentId]);
    await reopen(q, ids);
    return ids;
  }

  /**
   * A new cycle starts: reminders set for a fixed moment move on by as many days as the due date, at the same time of
   * day, and fire again, unless the moved time is already past (completing a task very late must not set off a burst
   * of reminders). Without a previous due date there is nothing to move them relative to, so they are left alone.
   */
  private async shiftReminders(
    m: EntityManager,
    nodeId: number,
    shiftDays: number | null,
    timeZone: string,
  ): Promise<void> {
    if (shiftDays === null) return;
    const rows: { id: number; reminderDate: Date }[] = await m.query(
      'SELECT id, reminderDate FROM task_reminders WHERE nodeId = ? AND daysBefore IS NULL',
      [nodeId],
    );
    for (const r of rows) await this.moveReminder(m, r.id, shiftByDays(new Date(r.reminderDate), shiftDays, timeZone));
  }

  /** A reminder moved to a time still ahead fires (again); one moved to the past counts as sent. */
  private async moveReminder(m: EntityManager, id: number, at: Date): Promise<void> {
    const now = new Date();
    await m.query(
      `UPDATE task_reminders SET reminderDate = ?, sentAt = CASE WHEN ? > ? THEN NULL ELSE COALESCE(sentAt, ?) END
        WHERE id = ?`,
      [at, at, now, now, id],
    );
  }

  /**
   * Reminders set as "N days before the due date at HH:MM" follow the due date: recalculated in their
   * creator's time zone, and armed again when the new time is still ahead (one already past is marked
   * sent, so moving a due date never fires a burst of stale reminders). Without a due date they stay.
   */
  private async realignRelativeReminders(m: EntityManager, nodeIds: number[]): Promise<void> {
    if (!nodeIds.length) return;
    for (const r of await relativeReminders(sqlRunner(m), nodeIds)) {
      if (!r.dueDate) continue;
      await this.moveReminder(
        m,
        r.id,
        daysBeforeAt(
          { date: new Date(r.dueDate), hasTime: !!Number(r.dueHasTime) },
          r.daysBefore,
          r.atTime,
          safeTimeZone(r.timezone),
        ),
      );
    }
  }

  /**
   * Apply the same changes to many nodes atomically: all of them or none. `cycleDues`: for repeating tasks being
   * completed, the due date of the cycle the caller saw (as `cycleDue` in `update`), so a repeated request is harmless.
   */
  async updateMany(
    ids: number[],
    input: Partial<Node>,
    actorId?: number,
    cycleDues?: Map<number, Date | null>,
  ): Promise<Node[]> {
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
    const existing: Node[] = [];
    for (const part of chunks(ids)) existing.push(...(await this.nodeRepository.find({ where: { id: In(part) } })));
    const left = data.parentId !== undefined ? await this.projectIdsOf(ids) : null;
    const zone = await this.timeZoneOf(this.nodeRepository.manager, actorId);
    // What differs per task: how a date reads (some have a time, others a whole day), and the zone of its series.
    const own = new Map<number, Partial<Node>>();
    if (this.touchesSchedule(data)) {
      for (const n of existing) {
        const dated = this.wholeDays(n, data, zone);
        this.assertDateOrder(n, dated, zone);
        const fields = { ...pickDates(dated), ...seriesFields(n, dated, zone) };
        if (Object.keys(fields).length) own.set(n.id, fields);
      }
    }
    /** What was really saved to each node (a repeating task is not left done). */
    const saved = new Map<number, Partial<Node>>();
    const completed = new Map<number, CompletedCycle>();
    await inTransaction(this.nodeRepository.manager, async (m) => {
      saved.clear();
      completed.clear();
      if (data.parentId !== undefined) await this.holdPlace(m, ids, data.parentId ?? null);
      else await lockLive(sqlRunner(m), ids);
      const repo = m.getRepository(Node);
      // Repeating tasks that this completes each start their next cycle (or end their series); the rest get the plain change.
      const seen = data.status === NodeStatus.DONE ? existing.filter((n) => this.completesRepeatingTask(n, data)) : [];
      const seenDue = new Map<number, Date | null>();
      for (const n of seen) {
        const due = cycleDues?.get(n.id);
        seenDue.set(n.id, due === undefined ? (n.dueDate ?? null) : due && !n.dueHasTime ? toWholeDay(due, zone) : due);
      }
      const locked: Node[] = [];
      for (const part of chunks([...seenDue.keys()].sort((a, b) => a - b)))
        locked.push(
          ...(await repo.find({
            where: { id: In(part) },
            order: { id: 'ASC' },
            lock: { mode: 'pessimistic_write' },
          })),
        );
      // A task that goes somewhere else leaves its board column; one that is there already keeps it.
      if (data.parentId !== undefined) {
        for (const part of chunks(ids)) {
          await m
            .createQueryBuilder()
            .update(Node)
            .set({ bucketId: null })
            .where({ id: In(part) })
            .andWhere('bucketId IS NOT NULL AND NOT (parentId <=> :parentId)', { parentId: data.parentId })
            .execute();
        }
      }
      const repeating: Node[] = [];
      for (const n of locked) {
        // Completed by someone else a moment ago: this one gets the rest of the change only.
        if (await this.alreadyCompleted(m, n, seenDue.get(n.id) ?? null)) {
          saved.set(n.id, { ...omit(data, 'status', 'percentDone'), ...own.get(n.id) });
        } else if (this.completesRepeatingTask(n, data)) repeating.push(n);
      }
      const deadlines = await this.deadlinesOf(
        repeating.map((n) => n.id),
        zone,
        m,
      );
      const cycles = new Map<number, NonNullable<ReturnType<typeof recurrenceOnCompletion>>>();
      for (const node of repeating) {
        const change = { ...data, ...own.get(node.id) };
        const r = recurrenceOnCompletion(node, change, new Date(), zone, deadlines.get(node.id) ?? null);
        if (r) cycles.set(node.id, r);
      }
      // Counted before anything is unticked: each completed cycle keeps the items done at that moment.
      const itemCounts = await this.checklistCountsOf(m, repeating);
      const plain = ids.filter((id) => !cycles.has(id) && !saved.has(id));
      for (const id of plain) saved.set(id, own.has(id) ? { ...data, ...own.get(id) } : data);
      const same = plain.filter((id) => !own.has(id));
      for (const part of chunks(same)) await repo.update(part, data);
      for (const [id, change] of saved) {
        if (change !== data && Object.keys(change).length) await repo.update(id, change);
      }
      for (const node of repeating) {
        const completionId = await this.recordCompletion(
          m,
          node,
          { ...data, ...own.get(node.id) },
          zone,
          actorId,
          itemCounts.get(node.id),
        );
        const cycle: CompletedCycle = { completionId, repeatZone: node.repeatZone ?? null, subtasks: [], items: [] };
        completed.set(node.id, cycle);
        const r = cycles.get(node.id);
        if (!r) continue;
        const { shiftDays, ...change } = r;
        await repo.update(node.id, change);
        saved.set(node.id, change);
        await this.shiftReminders(m, node.id, shiftDays, change.repeatZone ?? zone);
        if (this.resetsSubtasks(node, data)) cycle.subtasks = await this.reopenSubtasks(m, node.id);
      }
      const unticked = await untickChecklists(
        m,
        repeating.filter((n) => n.isChecklist && cycles.has(n.id) && this.resetsSubtasks(n, data)).map((n) => n.id),
      );
      for (const [id, items] of unticked) (completed.get(id) as CompletedCycle).items = items;
      if (data.status !== undefined) await this.releaseMismatchedBuckets(m, ids);
      if (data.parentId !== undefined) await this.releaseForeignSubtreeBuckets(m, ids);
      // Same as `update`: moved under a parent or completed means sorted out of the Inbox.
      if (data.parentId != null || data.status === NodeStatus.DONE) {
        for (const part of chunks(ids)) await repo.update({ id: In(part), inbox: true }, { inbox: false });
      }
      if (data.dueDate !== undefined || cycles.size) {
        await this.realignRelativeReminders(m, data.dueDate !== undefined ? ids : [...cycles.keys()]);
      }
    });
    const nodes: Node[] = [];
    for (const part of chunks(ids)) {
      nodes.push(...(await this.nodeRepository.find({ where: { id: In(part) }, relations: { parent: true } })));
    }
    const byId = new Map(nodes.map((n) => [n.id, Object.assign(n, { children: [] as Node[] })]));
    for (const part of chunks(ids)) {
      const children = this.nodeRepository
        .createQueryBuilder('node')
        .where('node.parentId IN (:...part) AND node.type != :idea', { part, idea: NodeType.IDEA });
      for (const c of await this.listed(children)) byId.get(c.parentId as number)?.children.push(c);
    }
    // Looked up once for all: otherwise every listener would for each of the tasks.
    const projects = await this.projectIdsOf(ids);
    const before = new Map(existing.map((n) => [n.id, n]));
    nodes.forEach((n) => {
      const old = before.get(n.id);
      const change = saved.get(n.id) ?? data;
      // A tick repeated for a cycle that was already completed changed nothing.
      if (!Object.keys(change).length) return;
      const cycle = completed.get(n.id);
      this.announce('updated', n, projects.get(n.id) ?? null, {
        actorId: actorId ?? null,
        changes: old ? { ...diffFields(old, change), ...leftColumn(old, n) } : {},
        before: old,
        saved: change,
        fromProjectId: left?.get(n.id),
        ...(cycle ? { undo: { cycle } } : {}),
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
    const existing = await this.nodeRepository.find({ where: { id: In(ids) } });
    if (existing.length !== ids.length) throw new NotFoundException();
    const before = new Map(existing.map((n) => [n.id, n]));
    const time = (d: Date | null | undefined) => (d ? new Date(d).getTime() : null);
    const timeZone = await this.userTimeZone(actorId);
    const writes = changes.map((c) => {
      const node = before.get(c.id) as Node;
      const dates = { startDate: c.startDate, dueDate: c.dueDate } as Partial<Node>;
      const data = this.wholeDays(node, this.applyTimeFlags(node, dates), timeZone);
      this.assertDateOrder(node, data, timeZone);
      return { id: c.id, data: { ...data, ...seriesFields(node, data, timeZone) } };
    });
    await inTransaction(this.nodeRepository.manager, async (m) => {
      await lockLive(sqlRunner(m), ids);
      const repo = m.getRepository(Node);
      for (const w of writes) await repo.update(w.id, w.data);
      const dueMoved = writes.filter((w) => time(before.get(w.id)?.dueDate) !== time(w.data.dueDate)).map((w) => w.id);
      if (dueMoved.length) await this.realignRelativeReminders(m, dueMoved);
    });
    const nodes = await this.nodeRepository.find({ where: { id: In(ids) } });
    const projects = await this.projectIdsOf(ids);
    for (const n of nodes) {
      const old = before.get(n.id);
      const written = writes.find((w) => w.id === n.id)?.data;
      const changesOf =
        old && written ? diffFields(old, { startDate: written.startDate, dueDate: written.dueDate }) : {};
      this.announce('updated', n, projects.get(n.id) ?? null, { actorId: actorId ?? null, changes: changesOf });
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
      select: { id: true, type: true, parentId: true, dueDate: true, dueHasTime: true, bucketId: true },
    });
    if (before?.type === NodeType.PROJECT && (before.parentId ?? null) !== parentId) {
      const m = this.nodeRepository.manager;
      await this.assertProjectDeadline(m, { ...before, parentId }, await this.timeZoneOf(m, actorId), true);
    }
    const left = await this.projectIdsOf([id]);
    // null = top level; a bucket belongs to the old project. A node moved under another one is sorted out of the Inbox.
    await inTransaction(this.nodeRepository.manager, async (m) => {
      await this.holdPlace(m, [id], parentId);
      const change = { parentId, bucketId: null, ...(parentId !== null ? { inbox: false } : {}) };
      await m.getRepository(Node).update(id, change);
      await this.releaseForeignSubtreeBuckets(m, [id]);
    });
    const node = await this.findById(id);
    if (node) {
      const changes = {
        parentId: { from: before?.parentId ?? null, to: parentId },
        ...(before ? leftColumn(before, node) : {}),
      };
      this.announce('updated', node, undefined, { actorId: actorId ?? null, changes, fromProjectId: left.get(id) });
    }
    return node;
  }

  /**
   * Move a node and its whole live subtree to the trash (ideas under it are not part of it). Nothing
   * is deleted yet: every row of the subtree gets the same `deletedAt`, so `restore` brings back
   * exactly that set, and `purgeExpired` removes it for good after the retention period.
   * Attachments, comments, webhooks etc. stay in place while the node is in the trash.
   * A project of somebody else inside a deleted one does not go with it: it moves to its owner's top level, with
   * everything in it, and stays there when the deleted one is restored. That also holds for one already in the
   * trash, which its owner could not restore otherwise.
   */
  async remove(id: number, actorId?: number): Promise<void> {
    // Remember what is being deleted (and where it lived) for subscribers.
    const doomed = await this.findById(id);
    if (!doomed) return;
    const doomedProjectId = await this.projectIdOf(doomed);
    const at = new Date();
    const gone = await inTransaction(this.nodeRepository.manager, async (m) => {
      const q = sqlRunner(m);
      if (!(await lockLive(q, [id])).length) return null;
      // Read under the lock: an administrator may have just given the project to somebody else.
      const root = await m.getRepository(Node).findOne({ where: { id }, select: { id: true, ownerId: true } });
      const tree = await ownedSubtree(q, [id], root?.ownerId ?? null);
      const from = tree.others.length
        ? await m.getRepository(Node).find({
            where: { id: In(tree.others) },
            select: { id: true, parentId: true },
          })
        : [];
      await moveToTop(q, tree.others);
      await markTrashed(q, tree.ids, at, actorId ?? null);
      return { descendants: tree.liveBelow, from };
    });
    if (!gone) return; // someone else deleted it a moment ago
    const { descendants, from } = gone;
    // Their own history says so, before the deletion that caused it.
    for (const { id: movedId, parentId } of from) {
      const moved = await this.findById(movedId);
      if (!moved) continue;
      const changes = { parentId: { from: parentId ?? null, to: null } };
      this.announce('updated', moved, undefined, { actorId: actorId ?? null, changes, undo: { movedOut: true } });
    }
    this.announceTrashed(doomed, actorId, doomedProjectId, descendants);
  }

  /** Tell subscribers that a node went to the trash, after the transaction that put it there. */
  announceTrashed(node: Node, actorId?: number, projectId?: number | null, descendants = 0): void {
    const changes = {
      descendants: { from: descendants, to: 0 },
      parentId: { from: node.parentId ?? null, to: null },
    };
    this.announce('deleted', node, projectId, { actorId: actorId ?? null, changes });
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
    await inTransaction(this.nodeRepository.manager, async (m) => {
      const q = sqlRunner(m);
      const node = await lockTrashed(q, id);
      if (!node) throw new NotFoundException();
      if (node.parentId != null && !(await holdLive(q, node.parentId))) {
        throw new ConflictException('Restore the parent first');
      }
      await unmarkTrashed(q, await subtreeIds(q, [id], node.deletedAt, true));
    });
    const restored = await this.findById(id);
    if (!restored) throw new NotFoundException();
    this.announce('restored', restored, undefined, { actorId: actorId ?? null });
    return restored;
  }

  /**
   * Delete a trashed node for good, with everything below it that is in the trash, also what was deleted before it:
   * otherwise that would lose its project and turn into a personal task of whoever once created it. A project of
   * somebody else below it is not deleted but goes to its owner's trash.
   */
  async purge(id: number): Promise<void> {
    await this.hardDelete(async (q) => {
      const node = await lockTrashed(q, id);
      if (!node) throw new NotFoundException();
      return (await ownedSubtree(q, [id], node.ownerId, { trashedOnly: true })).ids;
    });
  }

  /** Delete everything that has been in the trash for longer than `days`; returns how many nodes. */
  async purgeExpired(days: number, now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const q = sqlRunner(this.nodeRepository.manager);
    let total = 0;
    for (;;) {
      const ids = await trashedBefore(q, cutoff, 1000);
      if (!ids.length) return total;
      // Locked and looked at again: one restored a moment ago stays.
      total += await this.hardDelete((locked) => lockTrashedBefore(locked, ids, cutoff));
    }
  }

  /**
   * Irreversibly delete the nodes `pick` finds (and locks) and everything hanging off them, in one transaction.
   * Rows without a foreign key to nodes are removed explicitly; attachment files are unlinked only
   * after the commit. Returns how many nodes went.
   */
  private async hardDelete(pick: (q: SqlRunner) => Promise<number[]>): Promise<number> {
    const files: string[] = [];
    const count = await inTransaction(this.nodeRepository.manager, async (m) => {
      const q = sqlRunner(m);
      files.length = 0;
      const ids = await pick(q);
      for (const part of chunks(ids)) {
        const inList = marks(part.length);
        (await q<{ path: string }>(`SELECT path FROM attachments WHERE nodeId IN (${inList})`, part)).forEach((a) =>
          files.push(a.path),
        );
        await q(`DELETE FROM webhook WHERE projectId IN (${inList})`, part);
        await q(`DELETE FROM kanban_buckets WHERE projectId IN (${inList})`, part);
        await q(`DELETE FROM reactions WHERE entityType IN ('project','task') AND entityId IN (${inList})`, part);
        await q(`DELETE FROM node_revisions WHERE nodeId IN (${inList})`, part);
        await deleteNodes(q, part);
      }
      return ids.length;
    });
    for (const f of files) {
      const abs = resolve(f);
      if (abs.startsWith(UPLOADS_DIR + '/') && existsSync(abs)) unlink(abs, () => undefined);
    }
    return count;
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

  /**
   * A copy next to the original, made by `userId`: a project with its columns (no tasks), or a task with its labels and
   * checklist, assigned to them. Like anything new it starts open, with nothing done, and never archived.
   */
  async duplicate(id: number, userId: number): Promise<Node | null> {
    const original = await this.findById(id);
    if (!original) return null;
    const data = omit(original, 'id', 'createdAt', 'updatedAt', 'parent', 'children');
    const started = original.status != null && original.status !== NodeStatus.OPEN;
    return this.create(
      {
        ...data,
        name: original.name ? copyName(original.name) : undefined,
        title: original.title ? copyName(original.title) : undefined,
        ownerId: original.type === NodeType.PROJECT ? userId : original.ownerId,
        // The copy is made by the caller: keeping the original's author would credit them with it.
        createdBy: userId,
        isArchived: false,
        percentDone: 0,
        // The Inbox is its creator's: a copy of somebody else's task was never captured into this one.
        inbox: original.inbox === true && original.createdBy === userId,
        // The column it is in stands for the status it does not keep.
        ...(started ? { status: NodeStatus.OPEN, bucketId: null } : {}),
      },
      userId,
      async (m, copy) => {
        if (copy.type === NodeType.PROJECT) return this.copyBuckets(m, original.id, copy.id);
        await m.getRepository(TaskAssignee).insert({ node: { id: copy.id }, user: { id: userId } });
        const labels = await m
          .getRepository(TaskLabel)
          .find({ where: { node: { id: original.id } }, relations: { label: true } });
        if (labels.length)
          await m
            .getRepository(TaskLabel)
            .insert(labels.map((l) => ({ node: { id: copy.id }, label: { id: l.label.id } })));
        // The same items, all unticked.
        if (copy.isChecklist) await replaceChecklist(m, copy.id, await checklistTitles(m, original.id));
      },
    );
  }

  /** Done/total items of the checklist tasks among `nodes` (for list counters). */
  async checklistCounts(nodes: Node[]): Promise<Map<number, ChecklistCount>> {
    return this.checklistCountsOf(this.nodeRepository.manager, nodes);
  }

  async getTaskStats(projectIds: number[]): Promise<Record<number, { total: number; done: number }>> {
    const result: Record<number, { total: number; done: number }> = {};
    for (const ids of chunks(projectIds)) {
      const rows: { parentId: number; total: string; done: string }[] = await this.nodeRepository
        .createQueryBuilder('n')
        .select('n.parentId', 'parentId')
        .addSelect('COUNT(*)', 'total')
        .addSelect(`SUM(CASE WHEN n.status = 'done' THEN 1 ELSE 0 END)`, 'done')
        .where('n.type = :t', { t: NodeType.TASK })
        .andWhere('n.parentId IN (:...ids)', { ids })
        // Archived tasks are not in the project's list either.
        .andWhere('n.isArchived = false')
        .groupBy('n.parentId')
        .getRawMany();
      for (const row of rows) {
        result[Number(row.parentId)] = { total: Number(row.total), done: Number(row.done) };
      }
    }
    return result;
  }
}
