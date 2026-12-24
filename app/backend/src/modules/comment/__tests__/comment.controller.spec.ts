import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Mocks } from '../../../common/__tests__/test-utils';
import { asMock, authReq, validBody } from '../../../common/__tests__/test-utils';
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { Access, NodeAccessService } from '../../node/node-access.service';
import { CommentController } from '../comment.controller';
import { CommentService } from '../comment.service';
import { CommentCreateDto, CommentUpdateDto } from '../dto/comment.dto';
import { TaskService } from '../../task/task.service';
import { TaskAssigneeService } from '../../task-assignee/task-assignee.service';
import { DomainEvents } from '../../../common/domain-events';
import { NotificationService } from '../../notification/notification.service';

describe('CommentController', () => {
  let controller: CommentController;
  let service: CommentService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CommentController],
      providers: [
        {
          provide: NodeAccessService,
          useValue: {
            assertRead: jest.fn(),
            assertWrite: jest.fn(),
            assertAdmin: jest.fn(),
            assertCanModify: jest.fn(),
            assertCanUseAsParent: jest.fn(),
            sanitize: jest.fn((x) => x),
            level: jest.fn(async () => Access.NONE),
          },
        },
        {
          provide: CommentService,
          useValue: { findAll: jest.fn(), findById: jest.fn(), create: jest.fn(async (c) => ({ id: 1, ...c })) },
        },
        {
          provide: TaskService,
          useValue: { findById: jest.fn(async () => ({ id: 7, title: 'Ship it', createdBy: 3 })) },
        },
        {
          provide: TaskAssigneeService,
          useValue: { findByTask: jest.fn(async () => [{ user: { id: 4 } }, { user: { id: 2 } }]) },
        },
        { provide: DomainEvents, useValue: { emit: jest.fn() } },
        { provide: NotificationService, useValue: { notify: jest.fn(async () => undefined) } },
      ],
    }).compile();
    controller = module.get<CommentController>(CommentController);
    service = module.get<CommentService>(CommentService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('announces a new comment to webhooks', async () => {
    const events = asMock<{ events: Mocks }>(controller).events;
    await controller.create({ content: 'Looks good', taskId: 7 }, authReq(2, { username: 'ann' }));
    await new Promise((r) => setImmediate(r));
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'comment.created',
        nodeId: 7,
        owner: 3,
        data: expect.objectContaining({ taskId: 7, content: 'Looks good', authorId: 2 }),
      }),
    );
  });

  it('notifies the task creator and assignees about a new comment, not the commenter', async () => {
    const notifications = asMock<{ notifications: Mocks }>(controller).notifications;
    await controller.create({ content: 'Looks good', taskId: 7 }, authReq(2, { username: 'ann' }));
    await new Promise((r) => setImmediate(r)); // notification runs in the background
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'task_comment',
        recipients: [3, 4, 2],
        actorId: 2,
        actorName: 'ann',
        nodeId: 7,
        title: 'Ship it',
      }),
    );
  });

  describe('only the author changes a comment', () => {
    const comment = { id: 5, content: 'x', node: { id: 7 }, author: { id: 3 } };
    let access: Mocks;
    beforeEach(() => {
      jest.mocked(service.findById).mockResolvedValue(comment as never);
      access = asMock<{ access: Mocks }>(controller).access;
    });

    it('someone who cannot see the task gets 404, as for a missing comment', async () => {
      await expect(controller.findById(5, authReq(2))).rejects.toBeInstanceOf(NotFoundException);
      await expect(controller.update(5, { content: 'y' }, authReq(2))).rejects.toBeInstanceOf(NotFoundException);
      await expect(controller.remove(5, authReq(2))).rejects.toBeInstanceOf(NotFoundException);
    });

    it('the author too, once they lost access to the task', async () => {
      access.assertRead.mockRejectedValue(new NotFoundException());
      access.assertWrite.mockRejectedValue(new NotFoundException());
      await expect(controller.findById(5, authReq(3))).rejects.toBeInstanceOf(NotFoundException);
      await expect(controller.update(5, { content: 'y' }, authReq(3))).rejects.toBeInstanceOf(NotFoundException);
      await expect(controller.remove(5, authReq(3))).rejects.toBeInstanceOf(NotFoundException);
      expect(access.assertWrite).toHaveBeenCalledWith(3, 7);
    });

    it('a reader of the task who is not the author gets 403', async () => {
      access.level.mockResolvedValue(Access.WRITE);
      await expect(controller.update(5, { content: 'y' }, authReq(2))).rejects.toBeInstanceOf(ForbiddenException);
      await expect(controller.remove(5, authReq(2))).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});

describe('comment DTOs', () => {
  it('keep the text as typed and turn a numeric string into the task id', async () => {
    expect(await validBody(CommentCreateDto, { content: ' hi\n', taskId: '7' })).toEqual({
      content: ' hi\n',
      taskId: 7,
    });
    expect(await validBody(CommentUpdateDto, { content: 'x'.repeat(10000) })).toBeTruthy();
  });

  it.each<[string, unknown]>([
    ['no body', undefined],
    ['no text', { taskId: 7 }],
    ['a blank text', { content: ' \n ', taskId: 7 }],
    ['a text that is too long', { content: 'x'.repeat(10001), taskId: 7 }],
    ['a text that is not a string', { content: 5, taskId: 7 }],
    ['no task', { content: 'x' }],
    ['a bad task id', { content: 'x', taskId: 1.5 }],
    ['an unknown field', { content: 'x', taskId: 7, author: { id: 1 } }],
  ])('creating rejects %s', async (_name, body) => {
    await expect(validBody(CommentCreateDto, body)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('editing changes the text only', async () => {
    await expect(validBody(CommentUpdateDto, { content: 'x', taskId: 8 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validBody(CommentUpdateDto, { content: ' ' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
