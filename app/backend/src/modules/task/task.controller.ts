import { OneAtATime } from '../../common/interceptors/one-at-a-time.interceptor';
import type { AuthRequest } from '../../common/auth-user';
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Request,
  Headers,
} from '@nestjs/common';
import { usesLimitedToken } from '../../common/request-context';
import { assertTokenChangeRoom } from '../../common/token-change-limit';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { NeedsApproval } from '../../common/decorators/needs-approval.decorator';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TaskService, TaskFilter, TaskOccurrence, TaskWithProject } from './task.service';
import { Node, NodeType } from '../node/node.entity';
import { Access, NodeAccessService, permissionName } from '../node/node-access.service';
import { TaskAssignee } from '../task-assignee/task-assignee.entity';
import { TeamService } from '../team/team.service';
import { UserService } from '../user/user.service';
import { NotificationService } from '../notification/notification.service';
import { IDEMPOTENCY_HEADER, IdempotencyService } from '../idempotency/idempotency.service';
import { TaskLabelService } from '../task-label/task-label.service';
import { NodeRevisionService } from '../node-revision/node-revision.service';
import {
  TaskCreateDto,
  TaskUpdateDto,
  BulkTaskUpdateDto,
  TaskListQueryDto,
  TaskOccurrencesQueryDto,
  TaskPositionDto,
  ScheduleDto,
  archiveScope,
} from '../node/dto/node.dto';
import { parseDate } from '../../common/whole-day';

const MAX_OCCURRENCE_RANGE_MS = 100 * 24 * 3600 * 1000;

@LimitedTokens('nodes')
@Controller('tasks')
export class TaskController {
  constructor(
    private readonly taskService: TaskService,
    private readonly access: NodeAccessService,
    @InjectRepository(TaskAssignee)
    private readonly assignees: Repository<TaskAssignee>,
    private readonly teams: TeamService,
    private readonly users: UserService,
    private readonly notifications: NotificationService,
    private readonly idempotency: IdempotencyService,
    private readonly revisions: NodeRevisionService,
    private readonly taskLabels: TaskLabelService,
  ) {}

  /** Load a node and require it to be a task: /tasks/* must never act on projects. */
  private async requireTask(id: number): Promise<Node> {
    const node = await this.taskService.findById(Number(id));
    if (!node || node.type !== NodeType.TASK) throw new NotFoundException();
    return node;
  }

  @Get()
  /** The Archive's tasks carry `access`: only whoever may write in one can restore it. */
  async findAll(@Request() req: AuthRequest, @Query() q: TaskListQueryDto): Promise<TaskWithProject[]> {
    const filter = this.filterOf(req, q);
    const tasks = await this.taskService.findAll(filter);
    if (filter.archived !== 'only') return tasks;
    const levels = await this.access.levels(
      req.user.userId,
      tasks.map((t) => t.id),
    );
    for (const t of tasks) t.access = permissionName(levels.get(t.id) ?? Access.NONE);
    return tasks;
  }

  /** How many tasks the same query lists on all its pages (paging, the numbers on the dashboard). */
  @Get('count')
  async count(@Request() req: AuthRequest, @Query() q: TaskListQueryDto): Promise<{ total: number }> {
    return { total: await this.taskService.count(this.filterOf(req, q)) };
  }

  private filterOf(req: AuthRequest, q: TaskListQueryDto): TaskFilter {
    const filter: TaskFilter = { userId: req.user.userId };
    if (q.projectId) filter.projectId = q.projectId;
    if (q.includeSubtasks === 'true') filter.includeSubtasks = true;
    if (q.parentTaskId !== undefined) filter.parentTaskId = q.parentTaskId;
    if (q.status) filter.status = q.status;
    if (q.search) filter.search = q.search;
    if (q.sort) filter.sort = q.sort;
    if (q.order) filter.order = q.order;
    if (q.page) filter.page = q.page;
    if (q.limit) filter.limit = q.limit;
    if (q.priority !== undefined) filter.priority = q.priority;
    if (q.dueBefore) filter.dueBefore = new Date(q.dueBefore);
    if (q.dueAfter) filter.dueAfter = new Date(q.dueAfter);
    if (q.includeUndated === 'true') filter.includeUndated = true;
    if (q.excludeDone === 'true') filter.excludeDone = true;
    if (q.overdue === 'true') filter.overdue = true;
    if (q.inbox === 'true') filter.inbox = true;
    filter.archived = archiveScope(q);
    return filter;
  }

  /** Future cycles of repeating tasks in a date range (at most 100 days), for calendars. */
  @Get('occurrences')
  async occurrences(@Request() req: AuthRequest, @Query() q: TaskOccurrencesQueryDto): Promise<TaskOccurrence[]> {
    const from = new Date(q.from);
    const to = new Date(q.to);
    if (to.getTime() < from.getTime() || to.getTime() - from.getTime() > MAX_OCCURRENCE_RANGE_MS) {
      throw new BadRequestException('Range must be between 0 and 100 days');
    }
    return this.taskService.occurrences(req.user.userId, from, to, q.projectId, q.includeSubtasks === 'true');
  }

  @Get(':id')
  async findById(@Param('id') id: number, @Request() req: AuthRequest): Promise<Node> {
    await this.access.assertRead(req.user.userId, Number(id));
    const task = await this.taskService.findById(Number(id));
    if (!task) throw new NotFoundException();
    const [withProject] = await this.taskService.withProject([task], req.user.userId);
    // `access`: what the caller may do, so nobody is offered what would be refused.
    // `archivedRoot`: the archived node that makes this task read-only (itself or one above it), so the UI can say so.
    // `descriptionBy`: who wrote the description, so an agent can tell another person's text from the user's own.
    return Object.assign(withProject, {
      access: permissionName(await this.access.level(req.user.userId, task.id)),
      archivedRoot: await this.access.archivedRoot(task.id),
      descriptionBy: await this.revisions.descriptionBy(task),
    });
  }

  /** With an `Idempotency-Key` (a change queued offline), sending it again returns the task created the first time. */
  @Post()
  @TokenNeeds('add')
  create(
    @Body() body: TaskCreateDto,
    @Request() req: AuthRequest,
    @Headers(IDEMPOTENCY_HEADER) key?: string,
  ): Promise<Node> {
    return this.idempotency.once(
      req.user.userId,
      'task',
      key,
      () => this.createTask(body, req),
      (task) => task.id,
      // The replay re-checks access: whoever lost it since the first request gets 404, not the current task.
      async (id) => {
        await this.access.assertRead(req.user.userId, id);
        return this.requireTask(id);
      },
    );
  }

  private async createTask(body: TaskCreateDto, req: AuthRequest): Promise<Node> {
    const { assigneeId, inbox, labelIds, ...rest } = body;
    const data = this.taskService.normalizeTaskPayload(this.access.sanitize(rest));
    await this.access.assertCanUseAsParent(req.user.userId, data.parentId, NodeType.TASK);
    const assignee = assigneeId ?? req.user.userId;
    if (assignee !== req.user.userId) await this.assertCanAssign(req.user.userId, assignee, data.parentId);
    // All of them checked before anything is created: a task never appears with only some of its labels.
    const wanted = [...new Set(labelIds)];
    if (wanted.length) assertTokenChangeRoom(1 + wanted.length);
    const labels = await Promise.all(wanted.map((id) => this.taskLabels.usable(id, req.user.userId)));
    // Only a task captured without a parent goes to the Inbox; one with a project is already sorted.
    const task = await this.taskService.create(
      { ...data, createdBy: req.user.userId, inbox: inbox === true && data.parentId == null },
      req.user.userId,
    );
    // Every new task is assigned: to its creator unless they picked someone else.
    await this.assignees.save(this.assignees.create({ node: { id: task.id }, user: { id: assignee } }));
    for (const label of labels) await this.taskLabels.attach(task, label, req.user.userId);
    if (assignee !== req.user.userId) {
      void this.notifications.notify({
        type: 'task_assigned',
        recipients: [assignee],
        actorId: req.user.userId,
        actorName: req.user.username,
        nodeId: task.id,
        kind: 'task',
        title: task.title ?? '',
      });
    }
    return task;
  }

  /**
   * Another user may be assigned a new task when they can read its project, or (personal task)
   * when they are a member of a team the creator manages.
   */
  private async assertCanAssign(callerId: number, assigneeId: number, parentId?: number | null): Promise<void> {
    await this.users.assertActive(assigneeId);
    const allowed =
      parentId != null
        ? (await this.access.level(assigneeId, Number(parentId))) >= Access.READ
        : // This opens the task to them, and a limited API token shares nothing.
          !usesLimitedToken() && (await this.teams.isSelfOrManagedTeamMember(callerId, assigneeId));
    if (!allowed) throw new ForbiddenException('You cannot assign this task to that user');
  }

  @Post('bulk')
  @OneAtATime()
  @NeedsApproval('bulk', 'move')
  async bulkUpdate(@Body() body: BulkTaskUpdateDto, @Request() req: AuthRequest): Promise<Node[]> {
    const ids = body.ids;
    assertTokenChangeRoom(ids.length);
    // Every task must be writable by the caller before anything is changed.
    await this.access.assertWriteTasks(req.user.userId, ids);
    // These two say what a change to one task was meant for; here `cycles` does.
    const { cycleDue: _cycle, descriptionWas: _text, ...fields } = body.data ?? {};
    const data = this.taskService.normalizeTaskPayload(this.access.sanitize(fields));
    delete data.type;
    if (data.parentId !== undefined) {
      await this.access.assertCanReparent(req.user.userId, ids, data.parentId === null ? null : Number(data.parentId));
    }
    const cycles = new Map(body.cycles?.map((c) => [c.id, c.cycleDue === null ? null : parseDate(c.cycleDue)]));
    return this.taskService.bulkUpdate(ids, data, req.user.userId, cycles);
  }

  /**
   * New dates for several tasks at once, all or nothing (a Gantt drag and the dependent tasks it pushes).
   * The caller needs write access to every one of them.
   */
  @Post('schedule')
  @OneAtATime()
  @NeedsApproval('bulk')
  @HttpCode(HttpStatus.OK)
  async schedule(@Body() body: ScheduleDto, @Request() req: AuthRequest): Promise<TaskWithProject[]> {
    assertTokenChangeRoom(body.changes.length);
    await this.access.assertWriteTasks(
      req.user.userId,
      body.changes.map((c) => c.id),
    );
    return this.taskService.reschedule(
      body.changes.map((c) => ({
        id: c.id,
        startDate: c.startDate ? parseDate(c.startDate) : null,
        dueDate: c.dueDate ? parseDate(c.dueDate) : null,
      })),
      req.user.userId,
    );
  }

  @Put(':id')
  @NeedsApproval('move')
  async update(@Param('id') id: number, @Body() body: TaskUpdateDto, @Request() req: AuthRequest): Promise<Node> {
    const existing = await this.requireTask(id);
    await this.access.assertWrite(req.user.userId, existing.id);
    const { inbox, cycleDue, ...fields } = body;
    // The Inbox is the creator's own list: nobody else sorts a task in or out of it.
    if (inbox !== undefined) {
      if (existing.createdBy !== req.user.userId) throw new ForbiddenException('Only the creator can sort this task');
      await this.taskService.setInbox(existing.id, inbox && existing.parentId == null);
    }
    // Prevent mass-assignment of ownership/identity fields; type is immutable.
    const safeBody = this.taskService.normalizeTaskPayload(this.access.sanitize(fields));
    delete safeBody.type;
    if (safeBody.parentId !== undefined && safeBody.parentId !== existing.parentId) {
      await this.access.assertCanReparent(
        req.user.userId,
        [existing.id],
        safeBody.parentId === null ? null : Number(safeBody.parentId),
      );
    }
    const task = Object.keys(safeBody).length
      ? await this.taskService.update(
          id,
          safeBody,
          req.user.userId,
          cycleDue === undefined ? undefined : cycleDue === null ? null : parseDate(cycleDue),
          body.descriptionWas,
        )
      : await this.taskService.findById(existing.id);
    if (!task) throw new NotFoundException();
    const [withProject] = await this.taskService.withProject([task], req.user.userId);
    return withProject;
  }

  @Put(':id/duplicate')
  @TokenNeeds('add')
  async duplicate(@Param('id') id: number, @Request() req: AuthRequest): Promise<Node> {
    await this.requireTask(id);
    await this.access.assertWrite(req.user.userId, Number(id));
    const task = await this.taskService.duplicate(Number(id), req.user.userId);
    if (!task) throw new NotFoundException();
    return task;
  }

  @Post(':id/position')
  async updatePosition(
    @Param('id') id: number,
    @Body() body: TaskPositionDto,
    @Request() req: AuthRequest,
  ): Promise<Node> {
    const existing = await this.requireTask(id);
    await this.access.assertWrite(req.user.userId, existing.id);
    const task = await this.taskService.updatePosition(id, body.position);
    if (!task) throw new NotFoundException();
    return task;
  }

  @Delete(':id')
  @NeedsApproval('delete')
  async remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    const existing = await this.requireTask(id);
    await this.access.assertWrite(req.user.userId, existing.id);
    return this.taskService.remove(id, req.user.userId);
  }
}
