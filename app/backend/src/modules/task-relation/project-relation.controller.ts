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
import { Access, NodeAccessService } from '../node/node-access.service';
import { NodeService } from '../node/node.service';
import { NodeType, type Node } from '../node/node.entity';
import { DomainEvents } from '../../common/domain-events';
import { TaskRelationService, dependencyEdge, relationAuditValue, visibleRelations } from './task-relation.service';
import { PROJECT_RELATION_KINDS, TaskRelation, RelationKind } from './task-relation.entity';
import { AddProjectRelationDto } from './dto/project-relation.dto';

/**
 * Relations between two projects (blocks / blocked by / related / duplicates), stored in the same table as task
 * relations. Informational only: a blocked project is not locked. Changing them needs the same right as editing
 * the project (Manager or owner); the other project only has to be readable.
 */
@LimitedTokens('nodes')
@Controller('projects/:projectId/relations')
export class ProjectRelationController {
  constructor(
    private readonly relations: TaskRelationService,
    private readonly nodes: NodeService,
    private readonly access: NodeAccessService,
    private readonly events: DomainEvents,
  ) {}

  private async project(id: number): Promise<Node> {
    const project = await this.nodes.findById(id);
    if (project?.type !== NodeType.PROJECT) throw new NotFoundException();
    return project;
  }

  private audit(
    project: Node,
    actorId: number,
    otherId: number,
    other: Node | null,
    kind: RelationKind,
    added: boolean,
  ) {
    const value = relationAuditValue(kind, otherId, other, 'projectId');
    this.events.emit({
      name: 'project.relation_changed',
      data: { projectId: project.id },
      nodeId: project.id,
      owner: project.ownerId ?? null,
      actorId,
      title: project.name ?? null,
      changes: { relation: added ? { from: null, to: value } : { from: value, to: null } },
      auditOnly: true,
    });
  }

  @Get()
  async findAll(@Param('projectId') projectId: number, @Request() req: AuthRequest): Promise<TaskRelation[]> {
    await this.project(projectId);
    await this.access.assertRead(req.user.userId, Number(projectId));
    return visibleRelations(this.access, req.user.userId, projectId, await this.relations.findByTask(projectId));
  }

  @Post()
  async create(
    @Param('projectId') projectId: number,
    @Body() body: AddProjectRelationDto,
    @Request() req: AuthRequest,
  ): Promise<TaskRelation> {
    if (Number(body.relatedProjectId) === Number(projectId))
      throw new BadRequestException('A project cannot be related to itself');
    const project = await this.project(projectId);
    await this.access.assertCanModify(req.user.userId, project);
    await this.access.assertRead(req.user.userId, Number(body.relatedProjectId));
    const other = await this.nodes.findById(Number(body.relatedProjectId));
    if (other?.type !== NodeType.PROJECT)
      throw new BadRequestException('A project can only be related to another project');
    const edge = dependencyEdge(Number(projectId), Number(body.relatedProjectId), body.kind);
    if (edge && (await this.relations.wouldCreateCycle(edge.fromId, edge.toId))) {
      throw new BadRequestException('This dependency would create a cycle');
    }
    const created = await this.relations.create(Number(projectId), Number(body.relatedProjectId), body.kind);
    this.audit(project, req.user.userId, body.relatedProjectId, other, body.kind, true);
    return created;
  }

  @Delete(':kind/:relatedProjectId')
  @TokenNeeds('write')
  async remove(
    @Param('projectId') projectId: number,
    @Param('relatedProjectId') relatedProjectId: number,
    @Param('kind') kind: RelationKind,
    @Request() req: AuthRequest,
  ): Promise<void> {
    if (!PROJECT_RELATION_KINDS.includes(kind)) throw new BadRequestException('Unknown relation kind');
    const project = await this.project(projectId);
    await this.access.assertCanModify(req.user.userId, project);
    // Log only a relation that existed, and name the other project only to someone who can read it.
    if (!(await this.relations.remove(Number(projectId), Number(relatedProjectId), kind))) return;
    const other =
      (await this.access.level(req.user.userId, Number(relatedProjectId))) >= Access.READ
        ? await this.nodes.findById(Number(relatedProjectId))
        : null;
    this.audit(project, req.user.userId, relatedProjectId, other, kind, false);
  }
}
