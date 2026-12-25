import type { AuthRequest } from '../../common/auth-user';
import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  Request,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { daysBeforeAt } from '../../common/whole-day';
import { NodeService } from '../node/node.service';
import type { UserSummary } from '../../common/public-user';
import { UserService } from '../user/user.service';
import { AddReminderDto } from '../task-assignee/dto/task-links.dto';
import { NodeAccessService } from '../node/node-access.service';
import { TaskReminderService } from './task-reminder.service';
import { TaskService } from '../task/task.service';
import { TaskReminder } from './task-reminder.entity';

export const BOTH_KINDS = 'Give either a reminder date or days before the due date';
export const NOT_YOUR_REMINDER = 'Only the person who set a reminder can remove it';
export const NO_DUE_DATE = 'Set a due date first';

/** `owner`: who set it and is reminded; null: an old reminder, which goes to the task's creator and assignees. */
export type ReminderView = TaskReminder & { owner: UserSummary | null };

@LimitedTokens('nodes')
@Controller('tasks/:taskId/reminders')
export class TaskReminderController {
  constructor(
    private readonly taskReminderService: TaskReminderService,
    private readonly taskService: TaskService,
    private readonly access: NodeAccessService,
    private readonly nodes: NodeService,
    private readonly users: UserService,
  ) {}

  @Get()
  async findAll(@Param('taskId') taskId: number, @Request() req: AuthRequest): Promise<ReminderView[]> {
    const task = await this.taskService.findById(taskId);
    if (!task) throw new NotFoundException();
    await this.access.assertRead(req.user.userId, Number(taskId));
    const reminders = await this.taskReminderService.findByTask(taskId);
    const owners = await this.users.summaries(reminders.flatMap((r) => r.createdBy ?? []));
    return reminders.map((r) => ({ ...r, owner: (r.createdBy != null && owners.get(r.createdBy)) || null }));
  }

  @Post()
  async create(
    @Param('taskId') taskId: number,
    @Body() body: AddReminderDto,
    @Request() req: AuthRequest,
  ): Promise<TaskReminder> {
    const task = await this.taskService.findById(taskId);
    if (!task) throw new NotFoundException();
    await this.access.assertWrite(req.user.userId, Number(taskId));
    if (body.daysBefore === undefined) {
      return this.taskReminderService.create(taskId, new Date(body.reminderDate as string), req.user.userId);
    }
    if (body.reminderDate !== undefined) throw new BadRequestException(BOTH_KINDS);
    if (!task.dueDate) throw new BadRequestException(NO_DUE_DATE);
    // Counted in the creator's time zone, which is also used whenever the due date moves it later.
    const timeZone = await this.nodes.userTimeZone(req.user.userId);
    const atTime = body.atTime as string;
    const date = daysBeforeAt(
      { date: new Date(task.dueDate), hasTime: !!task.dueHasTime },
      body.daysBefore,
      atTime,
      timeZone,
    );
    return this.taskReminderService.create(taskId, date, req.user.userId, { daysBefore: body.daysBefore, atTime });
  }

  /** Everybody sets and removes their own; an old one without an owner is for whoever may change the task. */
  @Delete(':id')
  @TokenNeeds('write')
  async remove(@Param('taskId') taskId: number, @Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    const task = await this.taskService.findById(taskId);
    if (!task) throw new NotFoundException();
    await this.access.assertWrite(req.user.userId, Number(taskId));
    const reminder = await this.taskReminderService.findOne(Number(taskId), Number(id));
    if (!reminder) return;
    if (reminder.createdBy != null && reminder.createdBy !== req.user.userId) {
      throw new ForbiddenException(NOT_YOUR_REMINDER);
    }
    return this.taskReminderService.remove(Number(taskId), Number(id));
  }
}
