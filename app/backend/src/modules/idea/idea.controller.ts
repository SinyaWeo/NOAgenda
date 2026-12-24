import { OneAtATime } from '../../common/interceptors/one-at-a-time.interceptor';
import { MultiUserOnly } from '../../common/decorators/multi-user-only.decorator';
import type { AuthRequest } from '../../common/auth-user';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { NeedsApproval } from '../../common/decorators/needs-approval.decorator';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { IDEMPOTENCY_HEADER, IdempotencyService } from '../idempotency/idempotency.service';
import { TrashQueryDto, trashCursor } from '../node/dto/trash.dto';
import { RevisionPage } from '../node-revision/node-revision.service';
import { IdeaService, IdeaTrashEntry, IdeaView } from './idea.service';
import {
  IdeaConvertDto,
  IdeaCreateDto,
  IdeaHistoryQueryDto,
  IdeaListQueryDto,
  IdeaShareDto,
  IdeaTarget,
  IdeaUpdateDto,
} from './dto/idea.dto';

@Controller('ideas')
export class IdeaController {
  constructor(
    private readonly ideas: IdeaService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  @OneAtATime()
  @LimitedTokens('ideas')
  list(@Request() req: AuthRequest, @Query() q: IdeaListQueryDto): Promise<IdeaView[]> {
    return this.ideas.list(req.user.userId, {
      projectId: q.projectId,
      inbox: q.inbox === 'true',
      page: q.page,
      limit: q.limit,
    });
  }

  @Get('trash')
  @OneAtATime()
  @LimitedTokens('ideas')
  trash(@Request() req: AuthRequest, @Query() q: TrashQueryDto): Promise<IdeaTrashEntry[]> {
    return this.ideas.listTrashed(req.user.userId, trashCursor(q));
  }

  /** With an `Idempotency-Key` (a change queued offline), sending it again returns the idea created the first time. */
  @Post()
  @LimitedTokens('ideas')
  @TokenNeeds('add')
  create(
    @Body() body: IdeaCreateDto,
    @Request() req: AuthRequest,
    @Headers(IDEMPOTENCY_HEADER) key?: string,
  ): Promise<IdeaView> {
    const userId = req.user.userId;
    return this.idempotency.once(
      userId,
      'idea',
      key,
      () => this.ideas.create(userId, body),
      (idea) => idea.id,
      (id) => this.ideas.get(userId, id),
    );
  }

  @Put(':id')
  @NeedsApproval('move')
  @LimitedTokens('ideas')
  update(@Param('id') id: number, @Body() body: IdeaUpdateDto, @Request() req: AuthRequest): Promise<IdeaView> {
    return this.ideas.update(req.user.userId, Number(id), body);
  }

  @Post(':id/convert')
  @NeedsApproval('move')
  @LimitedTokens('ideas')
  convert(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: IdeaConvertDto,
    @Request() req: AuthRequest,
  ): Promise<{ type: IdeaTarget; id: number }> {
    return this.ideas.convert(req.user.userId, id, body.to);
  }

  /** Opens the idea to people for good, like sharing a project, so not with an API token. */
  @MultiUserOnly()
  @Put(':id/teams')
  @UseGuards(NoApiTokenGuard)
  setTeams(@Param('id') id: number, @Body() body: IdeaShareDto, @Request() req: AuthRequest): Promise<IdeaView> {
    return this.ideas.setTeams(req.user.userId, Number(id), body.teamIds);
  }

  @Delete(':id')
  @NeedsApproval('delete')
  @LimitedTokens('ideas')
  remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    return this.ideas.remove(req.user.userId, Number(id));
  }

  @Post(':id/restore')
  @LimitedTokens('ideas')
  @TokenNeeds('delete')
  restore(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<IdeaView> {
    return this.ideas.restore(req.user.userId, id);
  }

  /** Delete an idea that is in the trash for good. Never with an API token (see NodeTrashController.purge). */
  @Delete(':id/trash')
  @UseGuards(NoApiTokenGuard)
  purge(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<void> {
    return this.ideas.purge(req.user.userId, id);
  }

  @Get(':id/history')
  @OneAtATime()
  @LimitedTokens('ideas')
  history(
    @Param('id', ParseIntPipe) id: number,
    @Query() q: IdeaHistoryQueryDto,
    @Request() req: AuthRequest,
  ): Promise<RevisionPage> {
    return this.ideas.history(req.user.userId, id, q.before, q.limit);
  }

  @Post(':id/history/:revisionId/restore')
  @LimitedTokens('ideas')
  restoreRevision(
    @Param('id', ParseIntPipe) id: number,
    @Param('revisionId', ParseIntPipe) revisionId: number,
    @Request() req: AuthRequest,
  ): Promise<IdeaView> {
    return this.ideas.restoreRevision(req.user.userId, id, revisionId);
  }
}
