import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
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
import { TrashQueryDto, trashCursor } from '../node/dto/trash.dto';
import { Access, NodeAccessService } from '../node/node-access.service';
import {
  type DocumentInfo,
  type DocumentPage,
  type DocumentRevisionPage,
  DocumentService,
  type DocumentTrashEntry,
  type DocumentView,
} from './document.service';
import { DocumentCreateDto, DocumentOrderDto, DocumentRevisionQueryDto, DocumentUpdateDto } from './dto/document.dto';

/**
 * Documents of a task or project: whoever can read it reads them, WRITE on it (for a project too) changes them. An idea
 * is a 404 here: `IdeaDocumentController` has those.
 */
@LimitedTokens('nodes')
@Controller('nodes/:nodeId/documents')
export class NodeDocumentController {
  constructor(
    private readonly documents: DocumentService,
    private readonly access: NodeAccessService,
  ) {}

  @Get()
  async list(@Param('nodeId', ParseIntPipe) nodeId: number, @Request() req: AuthRequest): Promise<DocumentInfo[]> {
    await this.access.assertRead(req.user.userId, nodeId);
    return this.documents.list(nodeId);
  }

  /** The deleted ones, for whoever may bring them back. */
  @Get('trash')
  async trash(
    @Param('nodeId', ParseIntPipe) nodeId: number,
    @Request() req: AuthRequest,
  ): Promise<DocumentTrashEntry[]> {
    await this.access.assertWrite(req.user.userId, nodeId);
    return this.documents.trashOf(nodeId, await this.access.ownsNode(req.user.userId, nodeId));
  }

  @Get(':id')
  async get(
    @Param('nodeId', ParseIntPipe) nodeId: number,
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthRequest,
  ): Promise<DocumentPage> {
    const { userId } = req.user;
    await this.access.assertRead(userId, nodeId);
    const canWrite =
      (await this.access.level(userId, nodeId)) >= Access.WRITE && !(await this.access.archivedRoot(nodeId));
    return this.documents.page(nodeId, id, canWrite);
  }

  @Post()
  @TokenNeeds('add')
  async create(
    @Param('nodeId', ParseIntPipe) nodeId: number,
    @Body() body: DocumentCreateDto,
    @Request() req: AuthRequest,
  ): Promise<DocumentView> {
    await this.access.assertWrite(req.user.userId, nodeId);
    return this.documents.create(nodeId, body, req.user.userId);
  }

  @Put(':id')
  async update(
    @Param('nodeId', ParseIntPipe) nodeId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: DocumentUpdateDto,
    @Request() req: AuthRequest,
  ): Promise<DocumentView> {
    await this.access.assertWrite(req.user.userId, nodeId);
    return this.documents.update(nodeId, id, body, req.user.userId);
  }

  @Patch(':id/order')
  async move(
    @Param('nodeId', ParseIntPipe) nodeId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: DocumentOrderDto,
    @Request() req: AuthRequest,
  ): Promise<DocumentInfo[]> {
    await this.access.assertWrite(req.user.userId, nodeId);
    return this.documents.move(nodeId, id, body.afterId, req.user.userId);
  }

  /** To the trash. */
  @Delete(':id')
  @NeedsApproval('delete')
  async remove(
    @Param('nodeId', ParseIntPipe) nodeId: number,
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthRequest,
  ): Promise<void> {
    await this.access.assertWrite(req.user.userId, nodeId);
    await this.documents.remove(nodeId, id, req.user.userId);
  }

  @Post(':id/restore')
  @TokenNeeds('delete')
  async restore(
    @Param('nodeId', ParseIntPipe) nodeId: number,
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthRequest,
  ): Promise<DocumentView> {
    await this.access.assertWrite(req.user.userId, nodeId);
    return this.documents.restore(nodeId, id, req.user.userId);
  }

  /** Delete one that is in the trash for good: only the owner of the task or project, never with an API token. */
  @Delete(':id/trash')
  @UseGuards(NoApiTokenGuard)
  async purge(
    @Param('nodeId', ParseIntPipe) nodeId: number,
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthRequest,
  ): Promise<void> {
    await this.access.assertWrite(req.user.userId, nodeId);
    if (!(await this.access.ownsNode(req.user.userId, nodeId))) throw new ForbiddenException();
    await this.documents.purge(nodeId, id, req.user.userId);
  }

  @Get(':id/history')
  @OneAtATime()
  async history(
    @Param('nodeId', ParseIntPipe) nodeId: number,
    @Param('id', ParseIntPipe) id: number,
    @Query() q: DocumentRevisionQueryDto,
    @Request() req: AuthRequest,
  ): Promise<DocumentRevisionPage> {
    await this.access.assertRead(req.user.userId, nodeId);
    return this.documents.history(nodeId, id, q.before, q.limit);
  }

  @Post(':id/history/:revisionId/restore')
  async restoreRevision(
    @Param('nodeId', ParseIntPipe) nodeId: number,
    @Param('id', ParseIntPipe) id: number,
    @Param('revisionId', ParseIntPipe) revisionId: number,
    @Request() req: AuthRequest,
  ): Promise<DocumentView> {
    await this.access.assertWrite(req.user.userId, nodeId);
    return this.documents.restoreRevision(nodeId, id, revisionId, req.user.userId);
  }
}

@Controller('documents')
export class DocumentTrashController {
  constructor(private readonly documents: DocumentService) {}

  /** Deleted documents of the user, whatever they belonged to, a page at a time like `GET /trash`. */
  @Get('trash')
  list(@Query() q: TrashQueryDto, @Request() req: AuthRequest): Promise<DocumentTrashEntry[]> {
    return this.documents.myTrash(req.user.userId, trashCursor(q));
  }
}
