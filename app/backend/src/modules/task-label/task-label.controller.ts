import type { AuthRequest } from '../../common/auth-user';
import { Controller, Get, Post, Delete, Param, Body, Request, NotFoundException } from '@nestjs/common';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { AddTaskLabelDto } from '../task-assignee/dto/task-links.dto';
import { NodeAccessService } from '../node/node-access.service';
import { TaskLabelService } from './task-label.service';
import { TaskService } from '../task/task.service';
import { TaskLabel } from './task-label.entity';

@LimitedTokens('nodes')
@Controller('tasks/:taskId/labels')
export class TaskLabelController {
  constructor(
    private readonly taskLabelService: TaskLabelService,
    private readonly taskService: TaskService,
    private readonly access: NodeAccessService,
  ) {}

  @Get()
  async findAll(@Param('taskId') taskId: number, @Request() req: AuthRequest): Promise<TaskLabel[]> {
    const task = await this.taskService.findById(taskId);
    if (!task) throw new NotFoundException();
    await this.access.assertRead(req.user.userId, Number(taskId));
    return this.taskLabelService.findByTask(taskId);
  }

  @Post()
  async add(
    @Param('taskId') taskId: number,
    @Body() body: AddTaskLabelDto,
    @Request() req: AuthRequest,
  ): Promise<TaskLabel> {
    const task = await this.taskService.findById(taskId);
    if (!task) throw new NotFoundException();
    await this.access.assertWrite(req.user.userId, Number(taskId));
    const label = await this.taskLabelService.usable(body.labelId, req.user.userId);
    return this.taskLabelService.attach(task, label, req.user.userId);
  }

  @Delete(':labelId')
  @TokenNeeds('write')
  async remove(
    @Param('taskId') taskId: number,
    @Param('labelId') labelId: number,
    @Request() req: AuthRequest,
  ): Promise<void> {
    const task = await this.taskService.findById(taskId);
    if (!task) throw new NotFoundException();
    await this.access.assertWrite(req.user.userId, Number(taskId));
    await this.taskLabelService.detach(task, Number(labelId), req.user.userId);
  }
}
