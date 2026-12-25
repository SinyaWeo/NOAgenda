/**
 * Compatibility shim — delegates to NodeService filtering by type='task'.
 * All existing TaskController routes continue to work unchanged.
 */
import type { EntityManager } from 'typeorm';
import type { Permission } from '../project-user/project-user.entity';
import { BadRequestException, Injectable } from '@nestjs/common';
import { NodeService, NodeFilter, type ArchiveScope, type ProjectDeadline } from '../node/node.service';
import { Node, NodeType, NodeStatus } from '../node/node.entity';
import { normalizeParentRefs } from '../node/node-payload';
import { occurrencesBetween } from '../node/node-recurrence';
import type { ChecklistCount } from '../node/node-checklist';

// Re-export the shape consumers expect
export type Task = Node;

/** Most future cycles returned for one task, and for all of them together. */
const MAX_PER_TASK = 400;
const MAX_OCCURRENCES = 10_000;

export interface TaskFilter {
  userId: number;
  projectId?: number;
  /** With `projectId`: also the subtasks of its tasks, at any depth. */
  includeSubtasks?: boolean;
  parentTaskId?: number;
  status?: NodeStatus;
  search?: string;
  sort?: string;
  order?: 'ASC' | 'DESC';
  page?: number;
  limit?: number;
  priority?: number;
  dueBefore?: Date;
  dueAfter?: Date;
  includeUndated?: boolean;
  excludeDone?: boolean;
  overdue?: boolean;
  /** Only tasks in the user's Inbox (`userId` is required for it). */
  inbox?: boolean;
  /** Archived tasks and tasks below archived nodes (default: hidden, `NodeFilter.archived`). */
  archived?: ArchiveScope;
}

/** A future cycle of a repeating task (read-only: the task itself holds only its current cycle). */
export interface TaskOccurrence {
  taskId: number;
  title: string | null;
  dueDate: Date;
  /** Each cycle keeps the task's time of day. */
  dueHasTime: boolean;
  startHasTime: boolean;
  startDate: Date | null;
  status: NodeStatus | null;
  priority: number | null;
  projectId: number | null;
  /** For a subtask: the title of the task it is part of. */
  parentTitle: string | null;
}

/**
 * A task as listed: with the project it belongs to (null: a personal task) and the deadline it lives under
 * (the strictest due date of that project and the projects above it; null: none). A task due after it is
 * allowed, the UI only warns.
 */
export type TaskWithProject = Node & {
  projectId: number | null;
  projectDeadline: ProjectDeadline | null;
  /** Ticked/total items of a checklist task (null for a text task). */
  checklistCount: ChecklistCount | null;
  /** In a list, for a subtask: the title of the task it is part of. */
  parentTitle?: string | null;
  /** In the Archive: what the caller may do with it. */
  access?: Permission;
};

@Injectable()
export class TaskService {
  constructor(private readonly nodeService: NodeService) {}

  normalizeTaskPayload(data: object): Partial<Node> {
    return normalizeParentRefs(data);
  }

  /**
   * Tasks matching the filter, each with the project it belongs to (`projectId`, also for subtasks;
   * null for personal tasks), so lists can group them without walking the tree themselves.
   */
  async findAll(filter: TaskFilter): Promise<TaskWithProject[]> {
    const tasks = await this.nodeService.findAll(await this.nodeFilter(filter));
    const listed = await this.withProject(tasks, filter.userId);
    const parents = await this.parentTitles(listed);
    for (const t of listed) t.parentTitle = parents.get(t.id) ?? null;
    return listed;
  }

  /** How many tasks `findAll` has for this filter on all its pages. */
  async count(filter: TaskFilter): Promise<number> {
    return this.nodeService.count(await this.nodeFilter(filter));
  }

  /** For each subtask among `tasks` (with their projects), the title of the task it is part of. */
  private async parentTitles(
    tasks: Pick<TaskWithProject, 'id' | 'parentId' | 'projectId'>[],
  ): Promise<Map<number, string>> {
    const subtasks = tasks.filter((t) => t.parentId != null && t.parentId !== t.projectId);
    if (!subtasks.length) return new Map();
    const titles = await this.nodeService.titlesOf(subtasks.map((t) => t.parentId as number));
    return new Map(subtasks.map((t) => [t.id, titles.get(t.parentId as number) ?? '']));
  }

  private async nodeFilter(filter: TaskFilter): Promise<NodeFilter> {
    const nodeFilter: NodeFilter = { type: NodeType.TASK, userId: filter.userId };
    if (filter.projectId !== undefined) {
      if (filter.includeSubtasks) nodeFilter.inProject = filter.projectId;
      else nodeFilter.parentId = filter.projectId;
    }
    if (filter.parentTaskId !== undefined) nodeFilter.parentId = filter.parentTaskId;
    if (filter.status) nodeFilter.status = filter.status;
    if (filter.search) nodeFilter.search = filter.search;
    if (filter.sort) nodeFilter.sort = filter.sort;
    if (filter.order) nodeFilter.order = filter.order;
    if (filter.page) nodeFilter.page = filter.page;
    if (filter.limit) nodeFilter.limit = filter.limit;
    if (filter.priority !== undefined) nodeFilter.priority = filter.priority;
    if (filter.dueBefore) nodeFilter.dueBefore = filter.dueBefore;
    if (filter.dueAfter) nodeFilter.dueAfter = filter.dueAfter;
    if (filter.includeUndated) nodeFilter.includeUndated = true;
    if (filter.excludeDone) nodeFilter.excludeDone = true;
    if (filter.inbox) nodeFilter.inboxOf = filter.userId;
    if (filter.archived) nodeFilter.archived = filter.archived;
    if (filter.overdue) nodeFilter.overdue = await this.nodeService.overdueBounds(filter.userId);
    return nodeFilter;
  }

  /**
   * Add `projectId`, `projectDeadline` (worked out in the user's time zone) and `checklistCount` to each task.
   */
  async withProject<T extends Node>(tasks: T[], userId?: number): Promise<(T & TaskWithProject)[]> {
    if (!tasks.length) return [];
    const projects = await this.nodeService.projectIdsOf(tasks.map((t) => t.id));
    const timeZone = await this.nodeService.userTimeZone(userId);
    const deadlines = await this.nodeService.projectDeadlines([...new Set(projects.values())], timeZone);
    const counts = await this.nodeService.checklistCounts(tasks);
    return tasks.map((t) => {
      const projectId = projects.get(t.id) ?? null;
      return Object.assign(t, {
        projectId,
        projectDeadline: projectId != null ? (deadlines.get(projectId) ?? null) : null,
        checklistCount: counts.get(t.id) ?? null,
      });
    });
  }

  /** Future cycles of the user's visible repeating tasks that fall between `from` and `to`. */
  async occurrences(
    userId: number,
    from: Date,
    to: Date,
    projectId?: number,
    includeSubtasks = false,
  ): Promise<TaskOccurrence[]> {
    const tasks = await this.nodeService.findAll({
      type: NodeType.TASK,
      userId,
      recurringOnly: true,
      excludeDone: true,
      dueBefore: to,
      ...(projectId === undefined ? {} : includeSubtasks ? { inProject: projectId } : { parentId: projectId }),
    });
    const timeZone = await this.nodeService.userTimeZone(userId);
    const projects = await this.nodeService.projectIdsOf(tasks.map((t) => t.id));
    const deadlines = await this.nodeService.projectDeadlines([...new Set(projects.values())], timeZone);
    const parents = await this.parentTitles(
      tasks.map((t) => ({ id: t.id, parentId: t.parentId, projectId: projects.get(t.id) ?? null })),
    );
    const out: TaskOccurrence[] = [];
    for (const t of tasks) {
      const room = Math.min(MAX_PER_TASK, MAX_OCCURRENCES - out.length);
      if (room <= 0) break;
      const projectId = projects.get(t.id) ?? null;
      // A series ends at its project's deadline (the same rule as completing the task).
      const deadline = deadlines.get(projectId ?? -1) ?? null;
      for (const o of occurrencesBetween(t, from, to, timeZone, room, deadline)) {
        out.push({
          taskId: t.id,
          title: t.title ?? null,
          dueDate: o.dueDate,
          dueHasTime: !!t.dueHasTime,
          startHasTime: !!t.startHasTime,
          startDate: o.startDate ?? null,
          status: t.status ?? null,
          priority: t.priority ?? null,
          projectId,
          parentTitle: parents.get(t.id) ?? null,
        });
      }
    }
    return out;
  }

  async findById(id: number): Promise<Node | null> {
    return this.nodeService.findById(id);
  }

  /** `fill`: see NodeService.create. */
  async create(
    data: Partial<Node>,
    actorId?: number,
    fill?: (m: EntityManager, node: Node) => Promise<void>,
  ): Promise<Node> {
    return this.nodeService.create({ ...this.normalizeTaskPayload(data), type: NodeType.TASK }, actorId, fill);
  }

  async setInbox(id: number, inbox: boolean): Promise<void> {
    return this.nodeService.setInbox(id, inbox);
  }

  /** `cycleDue` and `descriptionWas`: see NodeService.update. */
  async update(
    id: number,
    data: Partial<Node>,
    actorId?: number,
    cycleDue?: Date | null,
    descriptionWas?: string,
  ): Promise<Node | null> {
    return this.nodeService.update(id, this.normalizeTaskPayload(data), actorId, cycleDue, descriptionWas);
  }

  /** See NodeService.reschedule; the result carries each task's project like the list does. */
  async reschedule(
    changes: { id: number; startDate: Date | null; dueDate: Date | null }[],
    actorId?: number,
  ): Promise<TaskWithProject[]> {
    return this.withProject(await this.nodeService.reschedule(changes, actorId), actorId);
  }

  async duplicate(id: number, createdBy?: number): Promise<Node | null> {
    return this.nodeService.duplicate(id, createdBy ?? 0);
  }

  async updatePosition(id: number, position: number): Promise<Node | null> {
    return this.nodeService.update(id, { position });
  }

  async bulkUpdate(
    ids: number[],
    data: Partial<Node>,
    userId?: number,
    cycleDues?: Map<number, Date | null>,
  ): Promise<Node[]> {
    const normalizedData = this.normalizeTaskPayload(data);
    if (!Object.keys(normalizedData).length) throw new BadRequestException('No fields to update');
    return this.nodeService.updateMany(ids, normalizedData, userId, cycleDues);
  }

  async remove(id: number, actorId?: number): Promise<void> {
    return this.nodeService.remove(id, actorId);
  }
}
