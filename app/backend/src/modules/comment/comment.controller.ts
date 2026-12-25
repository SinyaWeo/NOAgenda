import { OneAtATime } from '../../common/interceptors/one-at-a-time.interceptor';
import type { AuthRequest } from '../../common/auth-user';
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Request,
  UseGuards,
} from '@nestjs/common';
import { inBackground } from '../../common/request-context';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { NeedsApproval } from '../../common/decorators/needs-approval.decorator';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { CommentService } from './comment.service';
import { Comment } from './comment.entity';
import { CommentCreateDto, CommentUpdateDto } from './dto/comment.dto';
import { Access, NodeAccessService } from '../node/node-access.service';
import { TaskService } from '../task/task.service';
import { TaskAssigneeService } from '../task-assignee/task-assignee.service';
import { NotificationService } from '../notification/notification.service';
import { DomainEvents } from '../../common/domain-events';

@LimitedTokens('nodes')
@Controller('comments')
export class CommentController {
  constructor(
    private readonly commentService: CommentService,
    private readonly access: NodeAccessService,
    private readonly tasks: TaskService,
    private readonly assignees: TaskAssigneeService,
    private readonly notifications: NotificationService,
    private readonly events: DomainEvents,
  ) {}

  @Get()
  @OneAtATime()
  async findAll(@Query('taskId') taskId: number | undefined, @Request() req: AuthRequest): Promise<Comment[]> {
    if (!taskId) throw new BadRequestException('taskId query parameter is required');
    await this.access.assertRead(req.user.userId, Number(taskId));
    return this.commentService.findAll(Number(taskId));
  }

  @Get(':id')
  async findById(@Param('id') id: number, @Request() req: AuthRequest): Promise<Comment> {
    const comment = await this.commentService.findById(id);
    if (!comment) throw new NotFoundException();
    // Only the comment author may fetch a single comment by ID (others: as if it did not exist)
    if (comment.author?.id !== req.user.userId) throw new NotFoundException();
    // ...and only while they can still read the task: the comment comes with it.
    await this.access.assertRead(req.user.userId, comment.node?.id ?? 0);
    return comment;
  }

  @Post()
  @NeedsApproval('comment')
  @LimitedTokens('comments')
  async create(@Body() body: CommentCreateDto, @Request() req: AuthRequest): Promise<Comment> {
    const { content, taskId } = body;
    await this.access.assertWrite(req.user.userId, taskId);
    const comment = await this.commentService.create({
      content,
      node: { id: taskId },
      author: { id: req.user.userId },
    });
    inBackground(this.notifyAboutComment(taskId, req.user, comment));
    return comment;
  }

  /** Announces the new comment to webhooks, and tells the task's creator, assignees and earlier commenters (not the author). Never throws. */
  private async notifyAboutComment(
    taskId: number,
    actor: { userId: number; username: string },
    comment: Comment,
  ): Promise<void> {
    try {
      const task = await this.tasks.findById(taskId);
      if (!task) return;
      this.events.emit({
        name: 'comment.created',
        data: {
          id: comment.id,
          content: comment.content,
          taskId,
          authorId: actor.userId,
          createdAt: comment.createdAt,
        },
        nodeId: taskId,
        owner: task.createdBy ?? null,
        actorId: actor.userId,
        title: task.title ?? null,
        undo: { commentId: comment.id },
      });
      const assigned = await this.assignees.findByTask(taskId);
      await this.notifications.notify({
        type: 'task_comment',
        recipients: [
          task.createdBy,
          ...assigned.map((a) => a.user?.id),
          ...(await this.commentService.authorIds(taskId)),
        ],
        actorId: actor.userId,
        actorName: actor.username,
        nodeId: taskId,
        kind: 'task',
        title: task.title ?? '',
      });
    } catch {
      // a notification problem must never affect the comment
    }
  }

  /** The old text is not kept, so not with an API token (see `remove`). */
  @Put(':id')
  @UseGuards(NoApiTokenGuard)
  async update(@Param('id') id: number, @Body() body: CommentUpdateDto, @Request() req: AuthRequest): Promise<Comment> {
    const comment = await this.commentService.findById(id);
    if (!comment) throw new NotFoundException();
    await this.assertAuthor(comment, req.user.userId);
    if (body.content === comment.content) return comment;
    const updated = await this.commentService.update(id, { content: body.content, editedAt: new Date() });
    if (!updated) throw new NotFoundException();
    await this.audit('comment.updated', comment, req.user.userId);
    return updated;
  }

  /**
   * The author, or whoever manages the task (ADMIN: the project's owner and Managers, the creator of a personal task),
   * which the history says. There is no trash for comments, so not with an API token (see NodeTrashController.purge).
   */
  @Delete(':id')
  @UseGuards(NoApiTokenGuard)
  async remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    const comment = await this.commentService.findById(id);
    if (!comment) throw new NotFoundException();
    const own = comment.author?.id === req.user.userId;
    if (own) await this.assertAuthor(comment, req.user.userId);
    else await this.access.assert(req.user.userId, comment.node?.id ?? 0, Access.ADMIN);
    await this.commentService.remove(id);
    // The name goes when the account does (AccountService.forgetInHistory).
    const from = comment.author?.username ?? { deletedUser: true };
    await this.audit('comment.deleted', comment, req.user.userId, own ? undefined : { author: { from, to: null } });
  }

  /**
   * Only the author changes a comment, and only while they may write to the task (404 once they lost access to it,
   * 409 when it is archived). Others: 403 when they can read the task, 404 when not.
   */
  private async assertAuthor(comment: Comment, userId: number): Promise<void> {
    if (comment.author?.id === userId) return this.access.assertWrite(userId, comment.node?.id ?? 0);
    const canSee = comment.node?.id != null && (await this.access.level(userId, comment.node.id)) >= Access.READ;
    throw canSee ? new ForbiddenException() : new NotFoundException();
  }

  /** Record a comment edit or removal in the activity log only (webhooks do not get these). Never throws. */
  private async audit(
    name: string,
    comment: Comment,
    actorId: number,
    changes?: Record<string, unknown>,
  ): Promise<void> {
    try {
      const taskId = comment.node?.id;
      if (!taskId) return;
      const task = await this.tasks.findById(taskId);
      this.events.emit({
        name,
        data: { id: comment.id, taskId },
        nodeId: taskId,
        owner: task?.createdBy ?? null,
        actorId,
        title: task?.title ?? null,
        ...(changes ? { changes } : {}),
        auditOnly: true,
      });
    } catch {
      // the log must never affect the action
    }
  }
}
