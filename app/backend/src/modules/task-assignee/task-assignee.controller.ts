import { MultiUserOnly } from '../../common/decorators/multi-user-only.decorator';
import type { AuthRequest } from '../../common/auth-user';
import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  Request,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { usesLimitedToken } from '../../common/request-context';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { NeedsApproval } from '../../common/decorators/needs-approval.decorator';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { AddAssigneeDto } from './dto/task-links.dto';
import { Access, NodeAccessService } from '../node/node-access.service';
import { TaskAssigneeService } from './task-assignee.service';
import { TaskService } from '../task/task.service';
import { TaskAssignee } from './task-assignee.entity';
import { NotificationService } from '../notification/notification.service';
import { UserService } from '../user/user.service';
import { TeamService } from '../team/team.service';
import { DomainEvents } from '../../common/domain-events';

/** `canOpen`: false for someone who cannot work on the task any more. */
export type AssigneeView = TaskAssignee & { canOpen: boolean };

@MultiUserOnly()
@LimitedTokens('nodes')
@Controller('tasks/:taskId/assignees')
export class TaskAssigneeController {
  constructor(
    private readonly taskAssigneeService: TaskAssigneeService,
    private readonly taskService: TaskService,
    private readonly access: NodeAccessService,
    private readonly notifications: NotificationService,
    private readonly users: UserService,
    private readonly teams: TeamService,
    private readonly events: DomainEvents,
  ) {}

  private audit(
    task: { id: number; title?: string; createdBy?: number },
    actorId: number,
    from: { id: number; username: string } | null,
    to: { id: number; username: string } | null,
  ) {
    this.events.emit({
      name: 'task.assignee_changed',
      data: { taskId: task.id },
      nodeId: task.id,
      owner: task.createdBy ?? null,
      actorId,
      title: task.title ?? null,
      changes: { assignee: { from: from?.username ?? null, to: to?.username ?? null } },
      undo: { from: from?.id ?? null, to: to?.id ?? null },
      auditOnly: true,
    });
  }

  @Get()
  async findAll(@Param('taskId') taskId: number, @Request() req: AuthRequest): Promise<AssigneeView[]> {
    const task = await this.taskService.findById(taskId);
    if (!task) throw new NotFoundException();
    await this.access.assertRead(req.user.userId, Number(taskId));
    // Someone may have lost access since (or their account was locked): said here, so the task can be given to another.
    const rows = await this.taskAssigneeService.findByTask(taskId);
    const readers = rows.length ? await this.access.readersOf(Number(taskId)) : new Set<number>();
    return rows.map((a) => ({ ...a, canOpen: !!a.user && !a.user.isLocked && readers.has(a.user.id) }));
  }

  @Post()
  @NeedsApproval('share')
  async add(
    @Param('taskId') taskId: number,
    @Body() body: AddAssigneeDto,
    @Request() req: AuthRequest,
  ): Promise<TaskAssignee> {
    const task = await this.taskService.findById(taskId);
    if (!task) throw new NotFoundException();
    await this.access.assertWrite(req.user.userId, Number(taskId));
    // Only real, active users who can already see the task: no notifying strangers.
    await this.users.assertActive(body.userId);
    // Users who cannot see the task yet can still be assigned a top-level personal task when the caller
    // (ADMIN on it, i.e. its creator) manages a team they belong to: being assigned then grants them
    // access (NodeAccessService). Assignment never opens a project (or a subtask) to anyone: they need
    // access to the project first.
    const canSee = (await this.access.level(body.userId, Number(taskId))) >= Access.READ;
    if (!canSee) {
      const personalTopLevel = task.parentId == null;
      const isAdmin = (await this.access.level(req.user.userId, Number(taskId))) >= Access.ADMIN;
      if (
        !personalTopLevel ||
        usesLimitedToken() || // it shares nothing
        !isAdmin ||
        !(await this.teams.isSelfOrManagedTeamMember(req.user.userId, body.userId))
      ) {
        throw new BadRequestException('That user has no access to this task');
      }
    }
    const { assignee, added, before } = await this.taskAssigneeService.add(Number(taskId), body.userId);
    if (!added) return assignee; // nothing new to record or to tell anyone
    this.audit(task, req.user.userId, before, (await this.users.findByIdSafe(body.userId)) ?? null);
    void this.notifications.notify({
      type: 'task_assigned',
      recipients: [body.userId],
      actorId: req.user.userId,
      actorName: req.user.username,
      nodeId: Number(taskId),
      kind: 'task',
      title: task.title ?? '',
    });
    return assignee;
  }

  @Delete(':userId')
  @TokenNeeds('write')
  async remove(
    @Param('taskId') taskId: number,
    @Param('userId') userId: number,
    @Request() req: AuthRequest,
  ): Promise<void> {
    const task = await this.taskService.findById(taskId);
    if (!task) throw new NotFoundException();
    await this.access.assertWrite(req.user.userId, Number(taskId));
    const gone = (await this.taskAssigneeService.findByTask(taskId)).find((a) => a.user?.id === Number(userId));
    await this.taskAssigneeService.remove(taskId, userId);
    if (gone) this.audit(task, req.user.userId, gone.user ?? null, null);
  }
}
