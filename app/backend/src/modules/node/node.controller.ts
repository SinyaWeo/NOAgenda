import type { AuthRequest } from '../../common/auth-user';
import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  ParseIntPipe,
  Query,
  NotFoundException,
  BadRequestException,
  Request,
} from '@nestjs/common';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { NeedsApproval } from '../../common/decorators/needs-approval.decorator';
import type { TokenScope } from '../../common/token-scope';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { NodeService, NodeFilter } from './node.service';
import { type AudienceChange, NodeAccessService } from './node-access.service';
import { Permission } from '../project-user/project-user.entity';
import { normalizeParentRefs } from './node-payload';
import {
  archiveScope,
  NodeCreateDto,
  NodeUpdateDto,
  NodeMoveDto,
  NodeMoveCheckQueryDto,
  NodeListQueryDto,
} from './dto/node.dto';
import { Node, NodeType } from './node.entity';

/** A node as returned to the client; projects also carry the caller's permission on them. */
/** `tokenScope`: what the API token may do there, when it is limited to chosen projects. */
type NodeWithAccess = Node & { access?: Permission; tokenScope?: TokenScope };

@LimitedTokens('nodes')
@Controller('nodes')
export class NodeController {
  constructor(
    private readonly nodeService: NodeService,
    private readonly access: NodeAccessService,
  ) {}

  @Get()
  /** Projects in the result carry `access`: the caller's own permission on them. */
  async findAll(@Request() req: AuthRequest, @Query() q: NodeListQueryDto): Promise<NodeWithAccess[]> {
    const filter: NodeFilter = { userId: req.user.userId };
    if (q.type) filter.type = q.type;
    if (q.parentId !== undefined) filter.parentId = q.parentId === 'null' ? null : Number(q.parentId);
    if (q.status) filter.status = q.status;
    if (q.search) filter.search = q.search;
    if (q.sort) filter.sort = q.sort;
    if (q.order) filter.order = q.order;
    if (q.page) filter.page = q.page;
    if (q.limit) filter.limit = q.limit;
    filter.archived = archiveScope(q);
    const nodes: NodeWithAccess[] = await this.nodeService.findAll(filter);
    const projects = nodes.filter((n) => n.type === NodeType.PROJECT);
    if (projects.length) {
      const perms = await this.access.projectPermissions(req.user.userId, projects);
      const scopes = await this.access.tokenScopes(
        req.user.userId,
        projects.map((p) => p.id),
      );
      for (const p of projects) {
        p.access = perms.get(p.id);
        if (scopes) p.tokenScope = scopes.get(p.id);
      }
    }
    return nodes;
  }

  @Get(':id/children')
  async findChildren(@Param('id') id: number, @Request() req: AuthRequest): Promise<Node[]> {
    await this.access.assertRead(req.user.userId, Number(id));
    return this.nodeService.findChildren(Number(id));
  }

  @Get(':id/tree')
  async findTree(@Param('id') id: number, @Request() req: AuthRequest): Promise<Node> {
    await this.access.assertRead(req.user.userId, Number(id));
    const tree = await this.nodeService.findTree(Number(id));
    if (!tree) throw new NotFoundException();
    return tree;
  }

  @Get(':id')
  async findById(@Param('id') id: number, @Request() req: AuthRequest): Promise<NodeWithAccess> {
    await this.access.assertRead(req.user.userId, Number(id));
    const node: NodeWithAccess | null = await this.nodeService.findById(Number(id));
    if (!node) throw new NotFoundException();
    if (node.type === NodeType.PROJECT) {
      node.access = (await this.access.projectPermissions(req.user.userId, [node])).get(node.id);
    }
    return node;
  }

  @Post()
  @TokenNeeds('add')
  async create(@Body() body: NodeCreateDto, @Request() req: AuthRequest): Promise<Node> {
    if (body.type !== NodeType.PROJECT && body.type !== NodeType.TASK) {
      throw new BadRequestException('type must be "project" or "task"');
    }
    const data: Partial<Node> = normalizeParentRefs(this.access.sanitize(body));
    await this.access.assertCanUseAsParent(req.user.userId, data.parentId, body.type);
    if (body.type === NodeType.PROJECT) await this.access.assertProjectParent(data.parentId);
    if (body.type === NodeType.PROJECT) {
      data.ownerId = req.user.userId;
    } else {
      data.createdBy = req.user.userId;
    }
    return this.nodeService.create(data, req.user.userId);
  }

  @Put(':id')
  @NeedsApproval('move')
  async update(@Param('id') id: number, @Body() body: NodeUpdateDto, @Request() req: AuthRequest): Promise<Node> {
    const existing = await this.nodeService.findById(Number(id));
    if (!existing) throw new NotFoundException();
    await this.access.assertCanModify(req.user.userId, existing);
    const safeBody: Partial<Node> = normalizeParentRefs(this.access.sanitize(body));
    delete safeBody.type; // a node's type is immutable
    if (safeBody.parentId !== undefined && safeBody.parentId !== existing.parentId) {
      await this.access.assertCanReparent(
        req.user.userId,
        [existing.id],
        safeBody.parentId === null ? null : Number(safeBody.parentId),
      );
    }
    const node = await this.nodeService.update(Number(id), safeBody, req.user.userId);
    if (!node) throw new NotFoundException();
    return node;
  }

  @Put(':id/duplicate')
  @TokenNeeds('add')
  async duplicate(@Param('id') id: number, @Request() req: AuthRequest): Promise<Node> {
    const source = await this.nodeService.findById(Number(id));
    if (!source) throw new NotFoundException();
    // A copy of a task lands in the same project, so it needs write access there.
    if (source.type === NodeType.PROJECT) await this.access.assertCanCopy(req.user.userId, source.id);
    else await this.access.assertWrite(req.user.userId, source.id);
    await this.access.assertCanUseAsParent(req.user.userId, source.parentId, source.type);
    const node = await this.nodeService.duplicate(Number(id), req.user.userId);
    if (!node) throw new NotFoundException();
    return node;
  }

  /** Before a move by dragging: is it allowed, and does it change who can see the item? The same checks as the move. */
  @Get(':id/move-check')
  async moveCheck(
    @Param('id', ParseIntPipe) id: number,
    @Query() q: NodeMoveCheckQueryDto,
    @Request() req: AuthRequest,
  ): Promise<AudienceChange> {
    const existing = await this.nodeService.findById(id);
    if (!existing) throw new NotFoundException();
    const parentId = q.parentId ?? null;
    await this.access.assertCanModify(req.user.userId, existing);
    await this.access.assertCanReparent(req.user.userId, [existing.id], parentId);
    return this.access.audienceChange(req.user.userId, existing, parentId);
  }

  @Patch(':id/move')
  @NeedsApproval('move')
  async move(@Param('id') id: number, @Body() body: NodeMoveDto, @Request() req: AuthRequest): Promise<Node> {
    const existing = await this.nodeService.findById(Number(id));
    if (!existing) throw new NotFoundException();
    await this.access.assertCanModify(req.user.userId, existing);
    await this.access.assertCanReparent(req.user.userId, [existing.id], body.parentId ?? null);
    const node = await this.nodeService.move(Number(id), body.parentId ?? null, req.user.userId);
    if (!node) throw new NotFoundException();
    return node;
  }

  @Patch(':id/archive')
  @TokenNeeds('archive')
  async archive(@Param('id') id: number, @Request() req: AuthRequest): Promise<Node> {
    const existing = await this.nodeService.findById(Number(id));
    if (!existing) throw new NotFoundException();
    await this.access.assertCanArchive(req.user.userId, existing);
    const node = await this.nodeService.archive(Number(id), req.user.userId);
    if (!node) throw new NotFoundException();
    return node;
  }

  @Patch(':id/unarchive')
  @TokenNeeds('archive')
  async unarchive(@Param('id') id: number, @Request() req: AuthRequest): Promise<Node> {
    const existing = await this.nodeService.findById(Number(id));
    if (!existing) throw new NotFoundException();
    await this.access.assertCanUnarchive(req.user.userId, existing);
    const node = await this.nodeService.unarchive(Number(id), req.user.userId);
    if (!node) throw new NotFoundException();
    return node;
  }

  @Delete(':id')
  @NeedsApproval('delete')
  async remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    const existing = await this.nodeService.findById(Number(id));
    if (!existing) throw new NotFoundException();
    await this.access.assertCanModify(req.user.userId, existing);
    await this.access.assertCanRemove(req.user.userId, existing);
    return this.nodeService.remove(Number(id), req.user.userId);
  }
}
