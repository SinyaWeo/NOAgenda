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
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { AddRelationDto } from '../task-assignee/dto/task-links.dto';
import { Access, NodeAccessService } from '../node/node-access.service';
import { TaskRelationService, dependencyEdge, relationAuditValue, visibleRelations } from './task-relation.service';
import { TaskService } from '../task/task.service';
import { TaskRelation, RelationKind } from './task-relation.entity';
import { DomainEvents } from '../../common/domain-events';
import { NodeType, type Node } from '../node/node.entity';

@LimitedTokens('nodes')
@Controller('tasks/:taskId/relations')
export class TaskRelationController {
  constructor(
    private readonly taskRelationService: TaskRelationService,
    private readonly taskService: TaskService,
    private readonly access: NodeAccessService,
    private readonly events: DomainEvents,
  ) {}

  /** The task behind `:taskId`; a project (or anything else) is not one, so 404. */
  private async task(id: number): Promise<Node> {
    const task = await this.taskService.findById(id);
    if (task?.type !== NodeType.TASK) throw new NotFoundException();
    return task;
  }

  private audit(
    task: Node,
    actorId: number,
    relatedTaskId: number,
    other: Node | null,
    kind: RelationKind,
    added: boolean,
  ) {
    const value = relationAuditValue(kind, relatedTaskId, other, 'taskId');
    this.events.emit({
      name: 'task.relation_changed',
      data: { taskId: task.id },
      nodeId: task.id,
      owner: task.createdBy ?? null,
      actorId,
      title: task.title ?? null,
      changes: { relation: added ? { from: null, to: value } : { from: value, to: null } },
      auditOnly: true,
    });
  }

  @Get()
  async findAll(@Param('taskId') taskId: number, @Request() req: AuthRequest): Promise<TaskRelation[]> {
    await this.task(taskId);
    await this.access.assertRead(req.user.userId, Number(taskId));
    return visibleRelations(this.access, req.user.userId, taskId, await this.taskRelationService.findByTask(taskId));
  }

  @Post()
  async create(
    @Param('taskId') taskId: number,
    @Body() body: AddRelationDto,
    @Request() req: AuthRequest,
  ): Promise<TaskRelation> {
    if (Number(body.relatedTaskId) === Number(taskId))
      throw new BadRequestException('A task cannot be related to itself');
    const task = await this.task(taskId);
    await this.access.assertWrite(req.user.userId, Number(taskId));
    await this.access.assertRead(req.user.userId, Number(body.relatedTaskId));
    const other = await this.taskService.findById(Number(body.relatedTaskId));
    if (other?.type !== NodeType.TASK) throw new BadRequestException('A task can only be related to another task');
    const edge = dependencyEdge(Number(taskId), Number(body.relatedTaskId), body.kind);
    if (edge && (await this.taskRelationService.wouldCreateCycle(edge.fromId, edge.toId))) {
      throw new BadRequestException('This dependency would create a cycle');
    }
    const created = await this.taskRelationService.create(taskId, body.relatedTaskId, body.kind);
    this.audit(task, req.user.userId, body.relatedTaskId, other, body.kind, true);
    return created;
  }

  @Delete(':kind/:relatedTaskId')
  @TokenNeeds('write')
  async remove(
    @Param('taskId') taskId: number,
    @Param('relatedTaskId') relatedTaskId: number,
    @Param('kind') kind: RelationKind,
    @Request() req: AuthRequest,
  ): Promise<void> {
    const task = await this.task(taskId);
    await this.access.assertWrite(req.user.userId, Number(taskId));
    // Log only a relation that existed, and name the other task only to someone who can read it: the id in the
    // path must not reveal anything (the answer is the same either way).
    if (!(await this.taskRelationService.remove(taskId, relatedTaskId, kind))) return;
    const other =
      (await this.access.level(req.user.userId, Number(relatedTaskId))) >= Access.READ
        ? await this.taskService.findById(Number(relatedTaskId))
        : null;
    this.audit(task, req.user.userId, relatedTaskId, other, kind, false);
  }
}
