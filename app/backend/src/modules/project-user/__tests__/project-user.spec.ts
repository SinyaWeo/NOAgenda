import type { Mocks } from '../../../common/__tests__/test-utils';
import { asMock, authReq, invalid } from '../../../common/__tests__/test-utils';
import type { Type, ArgumentMetadata } from '@nestjs/common';
import { BadRequestException, ForbiddenException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Access } from '../../node/node-access.service';
import { Permission } from '../project-user.entity';
import { AddProjectUserDto } from '../dto/project-sharing.dto';
import { ProjectUserController } from '../project-user.controller';
import { ProjectUserService } from '../project-user.service';
import { OUTSIDE_TEAM_SHARE } from '../share-audit';

const req = authReq(7, { username: 'ann' });
const flush = () => new Promise((r) => setImmediate(r));

describe('ProjectUserService', () => {
  let repo: Mocks;
  let service: ProjectUserService;

  beforeEach(() => {
    repo = {
      find: jest.fn(async () => []),
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => x),
      update: jest.fn(),
      delete: jest.fn(),
    };
    service = new ProjectUserService(asMock(repo));
  });

  it('findByProject loads user and project', async () => {
    await service.findByProject(3);
    expect(repo.find).toHaveBeenCalledWith({ where: { project: { id: 3 } }, relations: { user: true, project: true } });
  });

  it('add defaults to READ (least privilege)', async () => {
    await service.add(3, 9);
    expect(repo.save).toHaveBeenCalledWith({ project: { id: 3 }, user: { id: 9 }, permission: Permission.READ });
  });

  it('add honours an explicit permission', async () => {
    await service.add(3, 9, Permission.ADMIN);
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ permission: Permission.ADMIN }));
  });

  it('add propagates a duplicate-key error from the database', async () => {
    repo.save.mockRejectedValue(new Error('ER_DUP_ENTRY'));
    await expect(service.add(3, 9)).rejects.toThrow('ER_DUP_ENTRY');
  });

  it('update and remove are scoped to project AND user', async () => {
    await service.update(3, 9, Permission.WRITE);
    expect(repo.update).toHaveBeenCalledWith({ project: { id: 3 }, user: { id: 9 } }, { permission: Permission.WRITE });
    await service.remove(3, 9);
    expect(repo.delete).toHaveBeenCalledWith({ project: { id: 3 }, user: { id: 9 } });
  });
});

describe('ProjectUserController', () => {
  let access: Mocks;
  let service: Mocks;
  let projects: Mocks;
  let notifications: Mocks;
  let users: Mocks;
  let events: Mocks;
  let controller: ProjectUserController;

  beforeEach(() => {
    access = {
      assertProject: jest.fn(async () => undefined),
      inProjectTeams: jest.fn(async () => true),
      ownsProjectTree: jest.fn(async () => false),
    };
    service = {
      findByProject: jest.fn(async () => []),
      findOne: jest.fn(async () => ({ id: 1, permission: Permission.READ, user: { id: 9, username: 'bob' } })),
      add: jest.fn(async () => ({ id: 1 })),
      update: jest.fn(),
      remove: jest.fn(),
    };
    projects = { findById: jest.fn(async () => ({ id: 3, name: 'Alpha', ownerId: 1 })) };
    notifications = { notify: jest.fn(async () => undefined) };
    users = { assertActive: jest.fn(async () => undefined) };
    events = { emit: jest.fn() };
    controller = new ProjectUserController(
      asMock(service),
      asMock(projects),
      asMock(access),
      asMock(notifications),
      asMock(users),
      asMock(events),
    );
  });

  const shareEvent = () => events.emit.mock.calls.map((c) => c[0]).find((e) => e.name === 'project.share_changed');

  it('a Manager cannot share with someone outside the project teams', async () => {
    access.inProjectTeams.mockResolvedValue(false);
    await expect(controller.add(3, { userId: 9 }, req)).rejects.toThrow(OUTSIDE_TEAM_SHARE);
    expect(access.inProjectTeams).toHaveBeenCalledWith(9, 3);
    expect(access.ownsProjectTree).toHaveBeenCalledWith(7, 3);
    expect(service.add).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('a Manager cannot raise the permission of someone outside the project teams', async () => {
    access.inProjectTeams.mockResolvedValue(false);
    await expect(controller.update(3, 9, { permission: Permission.ADMIN }, req)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.update).not.toHaveBeenCalled();
  });

  it('the owner shares with an outsider, and it is logged as outside the teams', async () => {
    access.inProjectTeams.mockResolvedValue(false);
    access.ownsProjectTree.mockResolvedValue(true);
    await controller.add(3, { userId: 9, permission: Permission.WRITE }, req);
    expect(service.add).toHaveBeenCalledWith(3, 9, Permission.WRITE);
    expect(shareEvent()).toEqual({
      name: 'project.share_changed',
      data: { projectId: 3 },
      nodeId: 3,
      projectId: 3,
      owner: 1,
      actorId: 7,
      title: 'Alpha',
      changes: {
        share: { from: null, to: Permission.READ },
        target: { type: 'user', id: 9, name: 'bob' },
        outsideTeam: true,
      },
      auditOnly: true,
    });
  });

  it('a Manager shares with a team member, logged without the outside flag', async () => {
    await controller.add(3, { userId: 9 }, req);
    expect(access.ownsProjectTree).not.toHaveBeenCalled();
    expect(shareEvent().changes).toEqual({
      share: { from: null, to: Permission.READ },
      target: { type: 'user', id: 9, name: 'bob' },
    });
  });

  it('logs a permission change and a removal (a Manager may remove anyone)', async () => {
    await controller.update(3, 9, { permission: Permission.WRITE }, req);
    expect(shareEvent().changes.share).toEqual({ from: Permission.READ, to: Permission.WRITE });
    events.emit.mockClear();
    access.inProjectTeams.mockResolvedValue(false);
    await controller.remove(3, 9, req);
    expect(service.remove).toHaveBeenCalledWith(3, 9);
    expect(shareEvent().changes).toEqual(
      expect.objectContaining({ share: { from: Permission.READ, to: null }, outsideTeam: true }),
    );
  });

  it('update and remove of a grant that does not exist change and log nothing', async () => {
    service.findOne.mockResolvedValue(null);
    await controller.update(3, 9, { permission: Permission.WRITE }, req);
    await controller.remove(3, 9, req);
    expect(service.update).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('list requires ADMIN (readers do not see who else has access)', async () => {
    await controller.findAll(3, req);
    expect(access.assertProject).toHaveBeenCalledWith(7, 3, Access.ADMIN);
  });

  it('add/update/remove require ADMIN', async () => {
    await controller.add(3, { userId: 9 }, req);
    await controller.update(3, 9, { permission: Permission.WRITE }, req);
    await controller.remove(3, 9, req);
    expect(access.assertProject).toHaveBeenCalledTimes(3);
    for (const call of access.assertProject.mock.calls) expect(call).toEqual([7, 3, Access.ADMIN]);
  });

  it('add notifies the added user with project_added', async () => {
    await controller.add(invalid<number>('3'), { userId: 9, permission: Permission.WRITE }, req);
    await flush();
    expect(service.add).toHaveBeenCalledWith('3', 9, Permission.WRITE);
    expect(notifications.notify).toHaveBeenCalledWith({
      type: 'project_added',
      recipients: [9],
      actorId: 7,
      actorName: 'ann',
      nodeId: 3,
      kind: 'project',
      title: 'Alpha',
    });
  });

  it('add uses an empty title when the project cannot be found', async () => {
    projects.findById.mockResolvedValue(null);
    await controller.add(3, { userId: 9 }, req);
    await flush();
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ title: '' }));
  });

  it('add still succeeds when the notification fails', async () => {
    notifications.notify.mockRejectedValue(new Error('boom'));
    await expect(controller.add(3, { userId: 9 }, req)).resolves.toEqual({ id: 1 });
    await flush();
  });

  it('add rejects a missing or locked user without adding or notifying', async () => {
    users.assertActive.mockRejectedValue(new NotFoundException());
    await expect(controller.add(3, { userId: 9 }, req)).rejects.toBeInstanceOf(NotFoundException);
    await flush();
    expect(users.assertActive).toHaveBeenCalledWith(9);
    expect(service.add).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('add does not add or notify without ADMIN access', async () => {
    access.assertProject.mockRejectedValue(new ForbiddenException());
    await expect(controller.add(3, { userId: 9 }, req)).rejects.toBeInstanceOf(ForbiddenException);
    await flush();
    expect(service.add).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('add does not notify when adding the member fails (e.g. duplicate)', async () => {
    service.add.mockRejectedValue(new Error('dup'));
    await expect(controller.add(3, { userId: 9 }, req)).rejects.toThrow('dup');
    await flush();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('anybody may give up their own share, signed in; with a token it still takes a Manager', async () => {
    service.findOne.mockResolvedValue({ user: { username: 'ann' }, permission: Permission.READ });
    await controller.remove(3, 7, req);
    expect(access.assertProject).toHaveBeenLastCalledWith(7, 3, Access.READ);
    expect(service.remove).toHaveBeenCalledWith(3, 7);
    await controller.remove(3, 7, authReq(7, { viaApiToken: true }));
    expect(access.assertProject).toHaveBeenLastCalledWith(7, 3, Access.ADMIN);
  });

  it('update/remove do nothing when access is denied', async () => {
    access.assertProject.mockRejectedValue(new ForbiddenException());
    await expect(controller.remove(3, 9, req)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.update(3, 9, { permission: Permission.READ }, req)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.remove).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
  });
});

describe('AddProjectUserDto', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const meta = (metatype: Type<unknown>): ArgumentMetadata => ({ type: 'body', metatype });

  it('accepts userId with optional permission', async () => {
    await expect(pipe.transform({ userId: 2 }, meta(AddProjectUserDto))).resolves.toBeDefined();
    await expect(pipe.transform({ userId: 2, permission: 'admin' }, meta(AddProjectUserDto))).resolves.toBeDefined();
  });

  it.each([{}, { userId: 0 }, { userId: 'x' }, { userId: 1, permission: 'owner' }, { userId: 1, role: 'admin' }])(
    'rejects %j',
    async (body) => {
      await expect(pipe.transform(body, meta(AddProjectUserDto))).rejects.toBeInstanceOf(BadRequestException);
    },
  );
});
