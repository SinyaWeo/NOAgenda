import type { Mocks } from '../../../common/__tests__/test-utils';
import { asMock, authReq, invalid } from '../../../common/__tests__/test-utils';
import type { Type, ArgumentMetadata } from '@nestjs/common';
import { BadRequestException, ForbiddenException, ValidationPipe } from '@nestjs/common';
import { Access } from '../../node/node-access.service';
import { Permission } from '../../project-user/project-user.entity';
import { AddProjectTeamDto, SetPermissionDto } from '../../project-user/dto/project-sharing.dto';
import { ProjectTeamController } from '../project-team.controller';
import { ProjectTeamService } from '../project-team.service';
import { OUTSIDE_TEAM_SHARE } from '../../project-user/share-audit';

const req = authReq(7);

type RepoMock = Record<'find' | 'create' | 'save' | 'update' | 'delete', jest.Mock> & { manager: { query: jest.Mock } };

describe('ProjectTeamService', () => {
  let repo: RepoMock;
  let service: ProjectTeamService;

  beforeEach(() => {
    repo = {
      find: jest.fn(async () => []),
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => x),
      update: jest.fn(),
      delete: jest.fn(),
      manager: { query: jest.fn(async () => [{ 1: 1 }]) },
    };
    service = new ProjectTeamService(asMock(repo));
  });

  it('findByProject loads team and project', async () => {
    await service.findByProject(3);
    expect(repo.find).toHaveBeenCalledWith({ where: { project: { id: 3 } }, relations: { team: true, project: true } });
  });

  it('add defaults to READ permission', async () => {
    await service.add(3, 5);
    expect(repo.save).toHaveBeenCalledWith({ project: { id: 3 }, team: { id: 5 }, permission: Permission.READ });
  });

  it('add uses the given permission', async () => {
    await service.add(3, 5, Permission.ADMIN);
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ permission: Permission.ADMIN }));
  });

  it('update and remove are scoped to project AND team', async () => {
    await service.update(3, 5, Permission.WRITE);
    expect(repo.update).toHaveBeenCalledWith({ project: { id: 3 }, team: { id: 5 } }, { permission: Permission.WRITE });
    await service.remove(3, 5);
    expect(repo.delete).toHaveBeenCalledWith({ project: { id: 3 }, team: { id: 5 } });
  });

  it('canUseTeam is true for a member, passing team then user id (creating a team grants nothing)', async () => {
    await expect(service.canUseTeam(7, 5)).resolves.toBe(true);
    expect(repo.manager.query).toHaveBeenCalledWith(expect.stringContaining('team_members'), [5, 7]);
    expect(repo.manager.query).toHaveBeenCalledWith(expect.not.stringContaining('ownerId'), [5, 7]);
  });

  it('canUseTeam is false when the user does not belong to the team', async () => {
    repo.manager.query.mockResolvedValue([]);
    await expect(service.canUseTeam(7, 5)).resolves.toBe(false);
  });
});

describe('ProjectTeamController', () => {
  let access: Mocks;
  let service: Mocks;
  let nodes: Mocks;
  let events: Mocks;
  let controller: ProjectTeamController;

  beforeEach(() => {
    access = {
      assertProject: jest.fn(async () => undefined),
      teamInProjectTeams: jest.fn(async () => true),
      ownsProjectTree: jest.fn(async () => false),
    };
    service = {
      findByProject: jest.fn(async () => []),
      findOne: jest.fn(async () => ({ id: 1, permission: Permission.READ, team: { id: 5, name: 'Ops' } })),
      canUseTeam: jest.fn(async () => true),
      add: jest.fn(async () => ({ id: 1 })),
      update: jest.fn(),
      remove: jest.fn(),
    };
    nodes = { findById: jest.fn(async () => ({ id: 3, name: 'Alpha', ownerId: 1 })) };
    events = { emit: jest.fn() };
    controller = new ProjectTeamController(asMock(service), asMock(access), asMock(nodes), asMock(events));
  });

  const shareChanges = () => events.emit.mock.calls.map((c) => c[0].changes);

  it('logs adding, changing and removing a team grant', async () => {
    await controller.add(3, { teamId: 5 }, req);
    await controller.update(3, 5, { permission: Permission.WRITE }, req);
    await controller.remove(3, 5, req);
    const target = { type: 'team', id: 5, name: 'Ops' };
    expect(shareChanges()).toEqual([
      { share: { from: null, to: Permission.READ }, target },
      { share: { from: Permission.READ, to: Permission.WRITE }, target },
      { share: { from: Permission.READ, to: null }, target },
    ]);
    for (const [e] of events.emit.mock.calls) {
      expect(e).toEqual(
        expect.objectContaining({ name: 'project.share_changed', nodeId: 3, owner: 1, actorId: 7, auditOnly: true }),
      );
    }
  });

  it('list requires ADMIN (readers do not see who else has access)', async () => {
    await controller.findAll(3, req);
    expect(access.assertProject).toHaveBeenCalledWith(7, 3, Access.ADMIN);
  });

  it('add/update/remove require ADMIN', async () => {
    await controller.add(3, { teamId: 5 }, req);
    await controller.update(3, 5, { permission: Permission.WRITE }, req);
    await controller.remove(3, 5, req);
    for (const call of access.assertProject.mock.calls) expect(call).toEqual([7, 3, Access.ADMIN]);
    expect(access.assertProject).toHaveBeenCalledTimes(3);
  });

  it('add forwards permission and checks team usability for the caller', async () => {
    await controller.add(3, { teamId: 5, permission: Permission.WRITE }, req);
    expect(service.canUseTeam).toHaveBeenCalledWith(7, 5);
    expect(service.add).toHaveBeenCalledWith(3, 5, Permission.WRITE);
  });

  it('a Manager cannot bring in a team that has no grant here or above (an ad-hoc team could take in anyone)', async () => {
    access.teamInProjectTeams.mockResolvedValue(false);
    await expect(controller.add(3, { teamId: 5, permission: Permission.ADMIN }, req)).rejects.toThrow(
      OUTSIDE_TEAM_SHARE,
    );
    expect(access.teamInProjectTeams).toHaveBeenCalledWith(5, 3);
    expect(service.add).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('the owner may bring in any team of theirs, and the log marks it as from outside', async () => {
    access.teamInProjectTeams.mockResolvedValue(false);
    access.ownsProjectTree.mockResolvedValue(true);
    await controller.add(3, { teamId: 5 }, req);
    expect(access.ownsProjectTree).toHaveBeenCalledWith(7, 3);
    expect(service.add).toHaveBeenCalled();
    expect(shareChanges()[0]).toEqual(expect.objectContaining({ outsideTeam: true }));
  });

  it('a Manager may add a team already shared on a project above, unmarked', async () => {
    await controller.add(3, { teamId: 5 }, req);
    expect(access.ownsProjectTree).not.toHaveBeenCalled();
    expect(shareChanges()[0]).not.toHaveProperty('outsideTeam');
  });

  it('add refuses a team the caller does not belong to', async () => {
    service.canUseTeam.mockResolvedValue(false);
    await expect(controller.add(3, { teamId: 5 }, req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.add).not.toHaveBeenCalled();
  });

  it('add does not check the team when the caller is not project admin', async () => {
    access.assertProject.mockRejectedValue(new ForbiddenException());
    await expect(controller.add(3, { teamId: 5 }, req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.canUseTeam).not.toHaveBeenCalled();
  });

  it('update/remove do nothing when access is denied', async () => {
    access.assertProject.mockRejectedValue(new ForbiddenException());
    await expect(controller.remove(3, 5, req)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.update(3, 5, { permission: Permission.READ }, req)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.remove).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
  });
});

describe('team sharing DTOs', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const meta = (metatype: Type<unknown>): ArgumentMetadata => ({ type: 'body', metatype });

  it('accepts valid bodies', async () => {
    await expect(pipe.transform({ teamId: 2, permission: 'write' }, meta(AddProjectTeamDto))).resolves.toBeDefined();
    await expect(pipe.transform({ permission: 'admin' }, meta(SetPermissionDto))).resolves.toBeDefined();
  });

  it.each([{}, { teamId: 0 }, { teamId: '2' }, { teamId: 1, permission: 'owner' }, { teamId: 1, projectId: 2 }])(
    'rejects invalid add body %j',
    async (body) => {
      await expect(pipe.transform(body, meta(AddProjectTeamDto))).rejects.toBeInstanceOf(BadRequestException);
    },
  );

  it('SetPermissionDto requires a valid permission', async () => {
    await expect(pipe.transform({}, meta(SetPermissionDto))).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ permission: 'root' }, meta(SetPermissionDto))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
