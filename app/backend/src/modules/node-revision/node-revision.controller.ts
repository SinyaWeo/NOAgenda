import { OneAtATime } from '../../common/interceptors/one-at-a-time.interceptor';
import type { AuthRequest } from '../../common/auth-user';
import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { NodeAccessService } from '../node/node-access.service';
import { NodeService } from '../node/node.service';
import { Node } from '../node/node.entity';
import { NodeRevisionService, RevisionPage } from './node-revision.service';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { RevisionQueryDto, UndoTextDto } from './dto/node-revision.dto';

@LimitedTokens('nodes')
@Controller('node-revisions')
export class NodeRevisionController {
  constructor(
    private readonly revisions: NodeRevisionService,
    private readonly nodes: NodeService,
    private readonly access: NodeAccessService,
  ) {}

  /** Saved titles and descriptions of a task or project you can read, newest first. */
  @Get()
  @OneAtATime()
  async list(@Query() q: RevisionQueryDto, @Request() req: AuthRequest): Promise<RevisionPage> {
    await this.access.assertRead(req.user.userId, q.nodeId);
    return this.revisions.list(q.nodeId, q.before, q.limit);
  }

  /**
   * Part of undoing an API token's change (`modules/token-undo`): put back a description longer than a request may
   * write, from what the entry kept. Session only; only whoever the token acted for may name the entry, else 404.
   */
  @Post('undo-text')
  @UseGuards(NoApiTokenGuard)
  async undoText(@Body() body: UndoTextDto, @Request() req: AuthRequest): Promise<{ ok: true }> {
    const kept = await this.revisions.textBefore(body.entryId, req.user.userId);
    const node = kept && (await this.nodes.findById(kept.nodeId));
    if (!node) throw new NotFoundException();
    await this.access.assertCanModify(req.user.userId, node);
    await this.nodes.update(node.id, { description: kept.description }, req.user.userId);
    return { ok: true };
  }

  /**
   * Put a revision's title and description back on its node (recorded as a new revision and audit entry). A checklist
   * has no text to show it in, so one is turned into text first: its items become a version of their own. A version
   * without a text (from when it was a checklist) changes only the title then.
   */
  @Post(':id/restore')
  async restore(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<Node> {
    const revision = await this.revisions.findById(id);
    if (!revision) throw new NotFoundException();
    const node = await this.nodes.findById(revision.nodeId);
    if (!node) throw new NotFoundException();
    await this.access.assertCanModify(req.user.userId, node);
    const text = revision.description ?? '';
    const patch: Partial<Node> = {};
    if (!node.isChecklist || text) patch.description = text;
    if (revision.title) patch.title = revision.title;
    if (node.isChecklist && text) await this.nodes.update(node.id, { isChecklist: false }, req.user.userId);
    const updated = Object.keys(patch).length ? await this.nodes.update(node.id, patch, req.user.userId) : node;
    if (!updated) throw new NotFoundException();
    return updated;
  }
}
