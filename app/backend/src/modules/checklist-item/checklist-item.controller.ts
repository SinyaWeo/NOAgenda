import type { AuthRequest } from '../../common/auth-user';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { DomainEvents } from '../../common/domain-events';
import { NodeAccessService } from '../node/node-access.service';
import { NodeService } from '../node/node.service';
import { NodeType, type Node } from '../node/node.entity';
import type { ChecklistItem } from './checklist-item.entity';
import { ChecklistItemService, type ChecklistWriteResult } from './checklist-item.service';
import {
  AddChecklistItemDto,
  ChecklistOrderDto,
  RestoreChecklistDto,
  UpdateChecklistItemDto,
} from './dto/checklist-item.dto';

export const NOT_A_CHECKLIST = 'This task is not a checklist';

/** The items of a checklist task. Reading needs read access to the task, every change write access. */
@LimitedTokens('nodes')
@Controller('tasks/:taskId/checklist')
export class ChecklistItemController {
  constructor(
    private readonly items: ChecklistItemService,
    private readonly nodes: NodeService,
    private readonly access: NodeAccessService,
    private readonly events: DomainEvents,
  ) {}

  /** The task, after the access check (which answers 404 to someone who cannot see it). */
  private async task(userId: number, taskId: number, write: boolean): Promise<Node> {
    if (write) await this.access.assertWrite(userId, taskId);
    else await this.access.assertRead(userId, taskId);
    const task = await this.nodes.findById(taskId);
    if (!task || task.type !== NodeType.TASK) throw new NotFoundException();
    return task;
  }

  private async checklistTask(userId: number, taskId: number): Promise<Node> {
    const task = await this.task(userId, taskId, true);
    if (!task.isChecklist) throw new BadRequestException(NOT_A_CHECKLIST);
    return task;
  }

  /** Audit only (like label changes): the item's title before and after, and its tick when that changed. */
  private audit(
    task: Node,
    actorId: number,
    item: { from: string | null; to: string | null },
    done: boolean | undefined,
    undo: Record<string, unknown>,
  ) {
    this.events.emit({
      name: 'task.checklist_changed',
      data: { taskId: task.id },
      nodeId: task.id,
      owner: task.createdBy ?? null,
      actorId,
      title: task.title ?? null,
      changes: { item, ...(done !== undefined ? { done: { from: !done, to: done } } : {}) },
      undo,
      auditOnly: true,
    });
  }

  @Get()
  async findAll(@Param('taskId', ParseIntPipe) taskId: number, @Request() req: AuthRequest): Promise<ChecklistItem[]> {
    await this.task(req.user.userId, taskId, false);
    return this.items.findByTask(taskId);
  }

  @Post()
  @TokenNeeds('add')
  async add(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Body() body: AddChecklistItemDto,
    @Request() req: AuthRequest,
  ): Promise<ChecklistWriteResult> {
    const task = await this.checklistTask(req.user.userId, taskId);
    const result = await this.items.add(taskId, body);
    this.audit(task, req.user.userId, { from: null, to: result.item?.title ?? null }, undefined, {
      op: 'added',
      itemId: result.item?.id ?? null,
    });
    return result;
  }

  /** Part of undoing an API token's switch to text (`modules/token-undo`): session only, it replaces the items. */
  @Post('restore')
  @UseGuards(NoApiTokenGuard)
  async restore(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Body() body: RestoreChecklistDto,
    @Request() req: AuthRequest,
  ): Promise<ChecklistItem[]> {
    await this.checklistTask(req.user.userId, taskId);
    return this.items.restore(taskId, body.entryId, req.user.userId);
  }

  @Put('order')
  async reorder(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Body() body: ChecklistOrderDto,
    @Request() req: AuthRequest,
  ): Promise<ChecklistItem[]> {
    await this.checklistTask(req.user.userId, taskId);
    return this.items.reorder(taskId, body.ids);
  }

  @Patch(':itemId')
  async update(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @Body() body: UpdateChecklistItemDto,
    @Request() req: AuthRequest,
  ): Promise<ChecklistWriteResult> {
    const task = await this.checklistTask(req.user.userId, taskId);
    const item = await this.items.get(taskId, itemId);
    const before = { title: item.title, done: item.done };
    const result = await this.items.update(item, body);
    const after = result.item ?? item;
    const ticked = after.done !== before.done ? after.done : undefined;
    if (after.title !== before.title || ticked !== undefined) {
      this.audit(task, req.user.userId, { from: before.title, to: after.title }, ticked, {
        op: 'edited',
        itemId: item.id,
        before,
      });
    }
    return result;
  }

  @Delete(':itemId')
  @TokenNeeds('write')
  async remove(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @Request() req: AuthRequest,
  ): Promise<ChecklistWriteResult> {
    const task = await this.checklistTask(req.user.userId, taskId);
    const item = await this.items.get(taskId, itemId);
    const result = await this.items.remove(item);
    this.audit(task, req.user.userId, { from: item.title, to: null }, undefined, {
      op: 'removed',
      itemId: item.id,
      before: { title: item.title, done: item.done, position: item.position },
    });
    return result;
  }
}
