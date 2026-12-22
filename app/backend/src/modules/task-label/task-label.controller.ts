import type { AuthRequest } from '../../common/auth-user';
import { Controller, Get, Post, Delete, Param, Body, Request, NotFoundException } from '@nestjs/common';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { AddTaskLabelDto } from '../task-assignee/dto/task-links.dto';
import { NodeAccessService } from '../node/node-access.service';
import { TaskLabelService } from './task-label.service';
import { TaskService } from '../task/task.service';
import { LabelService, canUseLabel } from '../label/label.service';
import type { Label } from '../label/label.entity';
import { TaskLabel } from './task-label.entity';
import { DomainEvents } from '../../common/domain-events';

@LimitedTokens('nodes')
@Controller('tasks/:taskId/labels')
export class TaskLabelController {
  constructor(
    private readonly taskLabelService: TaskLabelService,
    private readonly taskService: TaskService,
    private readonly access: NodeAccessService,
    private readonly labels: LabelService,
    private readonly events: DomainEvents,
  ) {}

  private audit(
    task: { id: number; title?: string; createdBy?: number },
    actorId: number,
    from: Label | null,
    to: Label | null,
  ) {
    this.events.emit({
      name: 'task.label_changed',
      data: { taskId: task.id },
      nodeId: task.id,
      owner: task.createdBy ?? null,
      actorId,
      title: task.title ?? null,
      // Titles for readers of the raw log, keys so the activity feed can show built-ins in the viewer's language.
      changes: {
        label: {
          from: from?.title ?? null,
          to: to?.title ?? null,
          fromKey: from?.builtinKey ?? null,
          toKey: to?.builtinKey ?? null,
        },
      },
      // For undo: the label itself, as its title may change or repeat.
      undo: { labelId: (to ?? from)?.id ?? null, added: to !== null },
      auditOnly: true,
    });
  }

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
    // Personal labels are per-user: you can only attach your own (no probing other users' labels) or a built-in.
    const label = await this.labels.findById(body.labelId);
    if (!label || !canUseLabel(label, req.user.userId)) throw new NotFoundException();
    const added = await this.taskLabelService.add(taskId, body.labelId);
    this.audit(task, req.user.userId, null, label);
    return added;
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
    const label = await this.labels.findById(Number(labelId));
    await this.taskLabelService.remove(taskId, labelId);
    this.audit(task, req.user.userId, label, null);
  }
}
