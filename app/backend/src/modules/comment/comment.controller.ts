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
import { usesLimitedToken } from '../../common/request-context';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { NeedsApproval } from '../../common/decorators/needs-approval.decorator';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { CommentService } from './comment.service';
import { Comment } from './comment.entity';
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
    if (usesLimitedToken()) await this.access.assertRead(req.user.userId, comment.node?.id ?? 0);
    return comment;
  }

  @Post()
  @NeedsApproval('comment')
  @LimitedTokens('comments')
  async create(@Body() body: { content: string; taskId: number }, @Request() req: AuthRequest): Promise<Comment> {
    if (typeof body?.content !== 'string' || !body.content.trim() || body.content.length > 10000) {
      throw new BadRequestException('content is required (max 10000 characters)');
    }
    const taskId = Number(body.taskId);
    if (!Number.isInteger(taskId) || taskId < 1) throw new BadRequestException('Invalid taskId');
    await this.access.assertWrite(req.user.userId, taskId);
    const comment = await this.commentService.create({
      content: body.content,
      node: { id: taskId },
      author: { id: req.user.userId },
    });
    void this.notifyAboutComment(taskId, req.user, comment);
    return comment;
  }

  /** Announces the new comment to webhooks, and tells the task's creator and assignees (not the commenter). Never throws. */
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
        recipients: [task.createdBy, ...assigned.map((a) => a.user?.id)],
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
  async update(@Param('id') id: number, @Body() body: Partial<Comment>, @Request() req: AuthRequest): Promise<Comment> {
    const comment = await this.commentService.findById(id);
    if (!comment) throw new NotFoundException();
    await this.assertAuthor(comment, req.user.userId);
    // Only the content field may change
    if (typeof body?.content !== 'string' || !body.content.trim() || body.content.length > 10000) {
      throw new BadRequestException('content is required (max 10000 characters)');
    }
    const updated = await this.commentService.update(id, { content: body.content });
    if (!updated) throw new NotFoundException();
    await this.audit('comment.updated', comment, req.user.userId);
    return updated;
  }

  /** There is no trash for comments, so not with an API token (see NodeTrashController.purge). */
  @Delete(':id')
  @UseGuards(NoApiTokenGuard)
  async remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    const comment = await this.commentService.findById(id);
    if (!comment) throw new NotFoundException();
    await this.assertAuthor(comment, req.user.userId);
    await this.commentService.remove(id);
    await this.audit('comment.deleted', comment, req.user.userId);
  }

  /** Only the author changes a comment (not on an archived task: 409): 403 for others who can read the task, 404 for anyone else. */
  private async assertAuthor(comment: Comment, userId: number): Promise<void> {
    if (comment.author?.id === userId) {
      // An archived task (or one inside an archived project) is read-only, its comments included.
      if (comment.node?.id != null) await this.access.assertNotArchived(comment.node.id);
      return;
    }
    const canSee = comment.node?.id != null && (await this.access.level(userId, comment.node.id)) >= Access.READ;
    throw canSee ? new ForbiddenException() : new NotFoundException();
  }

  /** Record a comment edit or removal in the activity log only (webhooks do not get these). Never throws. */
  private async audit(name: string, comment: Comment, actorId: number): Promise<void> {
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
        auditOnly: true,
      });
    } catch {
      // the log must never affect the action
    }
  }
}
