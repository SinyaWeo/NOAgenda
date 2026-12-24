import { OneAtATime } from '../../common/interceptors/one-at-a-time.interceptor';
import type { AuthRequest } from '../../common/auth-user';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { NodeAccessService } from '../node/node-access.service';
import { NodeService } from '../node/node.service';
import { Node, NodeType } from '../node/node.entity';
import { CreateTemplateDto, UpdateTemplateDto, UseTemplateDto } from './dto/template.dto';
import { TemplateService, type TemplateDetail } from './template.service';
import { TEMPLATE_WRONG_PARENT, type TemplateSummary, type TemplateTree } from './template.types';

/**
 * Personal project and task templates, plus the built-in starters. A template is a snapshot (see
 * `template-tree.ts`), so nothing here touches live nodes except saving (read access to the source)
 * and using one (the same checks as creating a project or task at the target).
 */
@OneAtATime()
@Controller('templates')
export class TemplateController {
  constructor(
    private readonly templates: TemplateService,
    private readonly access: NodeAccessService,
    private readonly nodes: NodeService,
  ) {}

  @Get()
  list(@Request() req: AuthRequest): Promise<TemplateSummary[]> {
    return this.templates.list(req.user.userId);
  }

  @Get('builtin/:key')
  builtin(@Param('key') key: string, @Request() req: AuthRequest): Promise<TemplateDetail> {
    return this.templates.builtinDetail(key, req.user.userId);
  }

  @Post('builtin/:key/use')
  @TokenNeeds('add')
  async useBuiltin(
    @Param('key') key: string,
    @Body() body: UseTemplateDto,
    @Request() req: AuthRequest,
  ): Promise<Node> {
    const { language } = await this.templates.userSettings(req.user.userId);
    const tree = this.templates.builtinTree(key, language);
    return this.use(tree, body, req.user.userId);
  }

  @Get(':id')
  detail(@Param('id') id: number, @Request() req: AuthRequest): Promise<TemplateDetail> {
    return this.templates.detail(id, req.user.userId);
  }

  @Post()
  async create(@Body() body: CreateTemplateDto, @Request() req: AuthRequest): Promise<TemplateDetail> {
    await this.access.assertCanCopy(req.user.userId, body.nodeId);
    const t = await this.templates.create(req.user.userId, body.nodeId, body.name, body.description);
    return this.templates.detail(t.id, req.user.userId);
  }

  @Patch(':id')
  async update(
    @Param('id') id: number,
    @Body() body: UpdateTemplateDto,
    @Request() req: AuthRequest,
  ): Promise<TemplateDetail> {
    await this.templates.update(id, req.user.userId, body);
    return this.templates.detail(id, req.user.userId);
  }

  @Delete(':id')
  @UseGuards(NoApiTokenGuard) // deleted for good
  remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    return this.templates.remove(id, req.user.userId);
  }

  @Post(':id/use')
  @TokenNeeds('add')
  async useOwn(@Param('id') id: number, @Body() body: UseTemplateDto, @Request() req: AuthRequest): Promise<Node> {
    const t = await this.templates.findOwn(id, req.user.userId);
    return this.use(t.data, body, req.user.userId);
  }

  /**
   * The same rules as creating at the target: a project goes at the top level or under a project the
   * user may write to; a task at the top level (personal) or under a project or task they may write to.
   */
  private async use(tree: TemplateTree, body: UseTemplateDto, userId: number): Promise<Node> {
    const parentId = body.parentId ?? null;
    if (parentId !== null) {
      await this.access.assertCanUseAsParent(userId, parentId);
      const parent = await this.nodes.findById(parentId);
      const allowed = tree.kind === 'project' ? [NodeType.PROJECT] : [NodeType.PROJECT, NodeType.TASK];
      if (!parent || !allowed.includes(parent.type)) throw new BadRequestException(TEMPLATE_WRONG_PARENT);
    }
    return this.templates.instantiate(tree, userId, { name: body.name, parentId, startDate: body.startDate });
  }
}
