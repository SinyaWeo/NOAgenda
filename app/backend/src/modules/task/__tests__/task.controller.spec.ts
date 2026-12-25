import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { Access, NodeAccessService } from '../../node/node-access.service';
import { TaskController } from '../task.controller';
import { TaskService, type TaskWithProject } from '../task.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { TaskAssignee } from '../../task-assignee/task-assignee.entity';
import { TeamService } from '../../team/team.service';
import { UserService } from '../../user/user.service';
import { NotificationService } from '../../notification/notification.service';
import { IdempotencyService } from '../../idempotency/idempotency.service';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { NodeType } from '../../node/node.entity';
import { ScheduleDto } from '../../node/dto/node.dto';
import { asMock, authReq } from '../../../common/__tests__/test-utils';
import { TaskLabelService } from '../../task-label/task-label.service';
import { NodeRevisionService } from '../../node-revision/node-revision.service';

describe('TaskController', () => {
  let controller: TaskController;
  let service: TaskService;
  let access: NodeAccessService;
  let idempotency: IdempotencyService;
  let taskLabels: TaskLabelService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TaskController],
      providers: [
        {
          provide: NodeAccessService,
          useValue: {
            assertRead: jest.fn(),
            assertWrite: jest.fn(),
            assertWriteTasks: jest.fn(),
            levels: jest.fn(async () => new Map([[1, Access.READ]])),
            assertAdmin: jest.fn(),
            assertCanModify: jest.fn(),
            assertCanUseAsParent: jest.fn(),
            sanitize: jest.fn((x) => x),
          },
        },
        { provide: getRepositoryToken(TaskAssignee), useValue: { save: jest.fn(), create: jest.fn((x) => x) } },
        { provide: TeamService, useValue: { isSelfOrManagedTeamMember: jest.fn() } },
        { provide: UserService, useValue: { assertActive: jest.fn() } },
        { provide: NotificationService, useValue: { notify: jest.fn() } },
        { provide: NodeRevisionService, useValue: { descriptionBy: jest.fn(async () => null) } },
        { provide: TaskLabelService, useValue: { usable: jest.fn(async (id: number) => ({ id })), attach: jest.fn() } },
        { provide: IdempotencyService, useValue: { once: jest.fn((_u, _s, _k, create: () => unknown) => create()) } },
        {
          provide: TaskService,
          useValue: {
            findAll: jest.fn(),
            findById: jest.fn(),
            reschedule: jest.fn(async () => []),
            create: jest.fn(async () => ({ id: 50 })),
            normalizeTaskPayload: jest.fn((x) => x),
          },
        },
      ],
    }).compile();
    controller = module.get<TaskController>(TaskController);
    service = module.get<TaskService>(TaskService);
    access = module.get<NodeAccessService>(NodeAccessService);
    idempotency = module.get<IdempotencyService>(IdempotencyService);
    taskLabels = module.get<TaskLabelService>(TaskLabelService);
  });

  it('the Archive says what the caller may do with each task; other lists do not ask', async () => {
    jest.mocked(service.findAll).mockImplementation(async () => [asMock<TaskWithProject>({ id: 1 })]);
    expect(await controller.findAll(authReq(2), { archived: 'only' })).toEqual([{ id: 1, access: 'read' }]);
    expect(await controller.findAll(authReq(2), {})).toEqual([{ id: 1 }]);
    expect(access.levels).toHaveBeenCalledTimes(1);
  });

  describe('POST /tasks with labels', () => {
    it('puts each label on the new task once', async () => {
      await controller.create({ title: 'x', labelIds: [4, 5, 4] }, authReq(2));
      expect(service.create).toHaveBeenCalledWith({ title: 'x', createdBy: 2, inbox: false }, 2);
      expect(jest.mocked(taskLabels.attach).mock.calls.map(([task, label]) => [task.id, label.id])).toEqual([
        [50, 4],
        [50, 5],
      ]);
    });

    it('creates nothing when one of them may not be used', async () => {
      jest.mocked(taskLabels.usable).mockRejectedValueOnce(new NotFoundException());
      await expect(controller.create({ title: 'x', labelIds: [99] }, authReq(2))).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(service.create).not.toHaveBeenCalled();
    });
  });

  describe('POST /tasks with a repeated Idempotency-Key', () => {
    type Replay = (id: number) => Promise<unknown>;
    const replaying = () =>
      jest
        .mocked(idempotency.once)
        .mockImplementationOnce((_u, _s, _k, _create, _id, replay) => (replay as Replay)(41) as never);

    it('answers 404 to someone who lost access since the first request, without loading the task', async () => {
      replaying();
      jest.mocked(access.assertRead).mockRejectedValueOnce(new NotFoundException());
      await expect(controller.create({ title: 'x' }, authReq(2), 'key-1')).rejects.toBeInstanceOf(NotFoundException);
      expect(access.assertRead).toHaveBeenCalledWith(2, 41);
      expect(service.findById).not.toHaveBeenCalled();
    });

    it('returns the task created the first time to someone who can still read it', async () => {
      replaying();
      jest.mocked(service.findById).mockResolvedValueOnce({ id: 41, type: NodeType.TASK } as never);
      await expect(controller.create({ title: 'x' }, authReq(2), 'key-1')).resolves.toMatchObject({ id: 41 });
    });
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('POST /tasks/schedule', () => {
    const body = {
      changes: [
        { id: 5, startDate: '2026-12-02T11:00:00.000Z', dueDate: '2026-12-04T11:00:00.000Z' },
        { id: 6, startDate: null, dueDate: '2026-12-06T11:00:00.000Z' },
      ],
    };

    it('checks write access on every task before changing any, then reschedules them together', async () => {
      await controller.schedule(body, authReq(2));
      expect(access.assertWriteTasks).toHaveBeenCalledWith(2, [5, 6]);
      expect(service.reschedule).toHaveBeenCalledWith(
        [
          { id: 5, startDate: new Date('2026-12-02T11:00:00.000Z'), dueDate: new Date('2026-12-04T11:00:00.000Z') },
          { id: 6, startDate: null, dueDate: new Date('2026-12-06T11:00:00.000Z') },
        ],
        2,
      );
    });

    it('changes nothing when one task is not writable', async () => {
      jest.mocked(access.assertWriteTasks).mockRejectedValueOnce(new ForbiddenException());
      await expect(controller.schedule(body, authReq(2))).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.reschedule).not.toHaveBeenCalled();
    });

    it('validates the body: dates or null, 1 to 500 changes', async () => {
      const errors = async (b: object) => (await validate(plainToInstance(ScheduleDto, b))).length;
      expect(await errors(body)).toBe(0);
      expect(await errors({ changes: [] })).toBeGreaterThan(0);
      expect(await errors({ changes: [{ id: 5, startDate: 'soon', dueDate: null }] })).toBeGreaterThan(0);
      expect(await errors({ changes: [{ id: 5, dueDate: null }] })).toBeGreaterThan(0); // startDate missing
      expect(
        await errors({
          changes: Array.from({ length: 501 }, (_, i) => ({ id: i + 1, startDate: null, dueDate: null })),
        }),
      ).toBeGreaterThan(0);
    });
  });
});
