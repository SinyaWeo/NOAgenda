import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import type { AuthRequest } from '../../common/auth-user';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { NeedsApproval } from '../../common/decorators/needs-approval.decorator';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { OneAtATime } from '../../common/interceptors/one-at-a-time.interceptor';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import {
  type DocumentInfo,
  type DocumentPage,
  type DocumentRevisionPage,
  DocumentService,
  type DocumentTrashEntry,
  type DocumentView,
} from '../document/document.service';
import {
  DocumentCreateDto,
  DocumentOrderDto,
  DocumentRevisionQueryDto,
  DocumentUpdateDto,
} from '../document/dto/document.dto';
import { IdeaService } from './idea.service';

/**
 * Documents of an idea: its creator changes them, whoever it is shared with reads them (`IdeaService`).
 */
@LimitedTokens('ideas')
@Controller('ideas/:ideaId/documents')
export class IdeaDocumentController {
  constructor(
    private readonly documents: DocumentService,
    private readonly ideas: IdeaService,
  ) {}

  @Get()
  async list(@Param('ideaId', ParseIntPipe) ideaId: number, @Request() req: AuthRequest): Promise<DocumentInfo[]> {
    await this.ideas.assertVisible(req.user.userId, ideaId);
    return this.documents.list(ideaId);
  }

  /** The deleted ones, for whoever may bring them back. */
  @Get('trash')
  async trash(
    @Param('ideaId', ParseIntPipe) ideaId: number,
    @Request() req: AuthRequest,
  ): Promise<DocumentTrashEntry[]> {
    await this.ideas.assertOwn(req.user.userId, ideaId);
    return this.documents.trashOf(ideaId, true);
  }

  @Get(':id')
  async get(
    @Param('ideaId', ParseIntPipe) ideaId: number,
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthRequest,
  ): Promise<DocumentPage> {
    return this.documents.page(ideaId, id, await this.ideas.assertVisible(req.user.userId, ideaId));
  }

  @Post()
  @TokenNeeds('add')
  async create(
    @Param('ideaId', ParseIntPipe) ideaId: number,
    @Body() body: DocumentCreateDto,
    @Request() req: AuthRequest,
  ): Promise<DocumentView> {
    await this.ideas.assertOwn(req.user.userId, ideaId);
    return this.documents.create(ideaId, body, req.user.userId);
  }

  @Put(':id')
  async update(
    @Param('ideaId', ParseIntPipe) ideaId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: DocumentUpdateDto,
    @Request() req: AuthRequest,
  ): Promise<DocumentView> {
    await this.ideas.assertOwn(req.user.userId, ideaId);
    return this.documents.update(ideaId, id, body, req.user.userId);
  }

  @Patch(':id/order')
  async move(
    @Param('ideaId', ParseIntPipe) ideaId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: DocumentOrderDto,
    @Request() req: AuthRequest,
  ): Promise<DocumentInfo[]> {
    await this.ideas.assertOwn(req.user.userId, ideaId);
    return this.documents.move(ideaId, id, body.afterId, req.user.userId);
  }

  /** To the trash. */
  @Delete(':id')
  @NeedsApproval('delete')
  async remove(
    @Param('ideaId', ParseIntPipe) ideaId: number,
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthRequest,
  ): Promise<void> {
    await this.ideas.assertOwn(req.user.userId, ideaId);
    await this.documents.remove(ideaId, id, req.user.userId);
  }

  @Post(':id/restore')
  @TokenNeeds('delete')
  async restore(
    @Param('ideaId', ParseIntPipe) ideaId: number,
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthRequest,
  ): Promise<DocumentView> {
    await this.ideas.assertOwn(req.user.userId, ideaId);
    return this.documents.restore(ideaId, id, req.user.userId);
  }

  /** Delete one that is in the trash for good: only the owner of the idea, never with an API token. */
  @Delete(':id/trash')
  @UseGuards(NoApiTokenGuard)
  async purge(
    @Param('ideaId', ParseIntPipe) ideaId: number,
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthRequest,
  ): Promise<void> {
    await this.ideas.assertOwn(req.user.userId, ideaId);
    await this.documents.purge(ideaId, id, req.user.userId);
  }

  @Get(':id/history')
  @OneAtATime()
  async history(
    @Param('ideaId', ParseIntPipe) ideaId: number,
    @Param('id', ParseIntPipe) id: number,
    @Query() q: DocumentRevisionQueryDto,
    @Request() req: AuthRequest,
  ): Promise<DocumentRevisionPage> {
    await this.ideas.assertVisible(req.user.userId, ideaId);
    return this.documents.history(ideaId, id, q.before, q.limit);
  }

  @Post(':id/history/:revisionId/restore')
  async restoreRevision(
    @Param('ideaId', ParseIntPipe) ideaId: number,
    @Param('id', ParseIntPipe) id: number,
    @Param('revisionId', ParseIntPipe) revisionId: number,
    @Request() req: AuthRequest,
  ): Promise<DocumentView> {
    await this.ideas.assertOwn(req.user.userId, ideaId);
    return this.documents.restoreRevision(ideaId, id, revisionId, req.user.userId);
  }
}
