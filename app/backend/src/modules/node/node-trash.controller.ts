import type { AuthRequest } from '../../common/auth-user';
import {
  Controller,
  Delete,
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
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { NodeAccessService } from './node-access.service';
import { TrashQueryDto, trashCursor } from './dto/trash.dto';
import { Node } from './node.entity';
import { NodeService } from './node.service';
import { NodeTrashService, TrashEntry } from './node-trash.service';

@LimitedTokens('nodes')
@Controller('trash')
export class NodeTrashController {
  constructor(
    private readonly trash: NodeTrashService,
    private readonly nodes: NodeService,
    private readonly access: NodeAccessService,
  ) {}

  @Get()
  list(@Request() req: AuthRequest, @Query() q: TrashQueryDto): Promise<TrashEntry[]> {
    return this.trash.list(req.user.userId, trashCursor(q));
  }

  /** Bring a deleted task or project back, with what was deleted along with it. */
  @Post(':id/restore')
  @TokenNeeds('delete')
  async restore(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<Node> {
    const node = await this.assertMayManage(id, req.user.userId);
    await this.access.assertCanRestore(node);
    return this.nodes.restore(id, req.user.userId);
  }

  /** Delete a trashed task or project for good: only its owner (`assertCanPurge`). Never with an API token: what a script or agent deletes stays restorable. */
  @Delete(':id')
  @UseGuards(NoApiTokenGuard)
  async purge(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<void> {
    const node = await this.assertMayManage(id, req.user.userId);
    await this.access.assertCanPurge(req.user.userId, node);
    await this.nodes.purge(id);
  }

  private async assertMayManage(id: number, userId: number): Promise<Node> {
    const node = await this.nodes.findTrashed(id);
    if (!node) throw new NotFoundException();
    await this.access.assertTrashed(userId, node);
    return node;
  }
}
