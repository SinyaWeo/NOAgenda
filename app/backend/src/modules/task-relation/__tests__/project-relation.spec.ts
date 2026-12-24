import type { DomainEvents } from '../../../common/domain-events';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ProjectRelationController } from '../project-relation.controller';
import type { TaskRelationService } from '../task-relation.service';
import { RelationKind } from '../task-relation.entity';
import type { NodeAccessService } from '../../node/node-access.service';
import { Access } from '../../node/node-access.service';
import type { NodeService } from '../../node/node.service';
import { NodeType } from '../../node/node.entity';
import { asMock, authReq, type Mocks } from '../../../common/__tests__/test-utils';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { AddProjectRelationDto } from '../dto/project-relation.dto';

const req = authReq(2);

describe('ProjectRelationController', () => {
  let service: Mocks;
  let nodes: Mocks;
  let access: Mocks;
  let events: Mocks;
  let controller: ProjectRelationController;

  beforeEach(() => {
    service = {
      findByTask: jest.fn(async () => []),
      create: jest.fn(async () => ({ id: 1 })),
      remove: jest.fn(),
      wouldCreateCycle: jest.fn(async () => false),
    };
    // 20 is a task; everything else is a project.
    nodes = {
      findById: jest.fn(async (id: number) => ({
        id,
        type: id === 20 ? NodeType.TASK : NodeType.PROJECT,
        name: `P${id}`,
        ownerId: 1,
      })),
    };
    access = {
      assertRead: jest.fn(),
      assertCanModify: jest.fn(),
      level: jest.fn(async () => Access.READ),
      archivedRoot: jest.fn(async () => null),
    };
    events = { emit: jest.fn() };
    controller = new ProjectRelationController(
      asMock<TaskRelationService>(service),
      asMock<NodeService>(nodes),
      asMock<NodeAccessService>(access),
      asMock<DomainEvents>(events),
    );
  });

  it('a Manager (assertCanModify) links two projects and the change is logged', async () => {
    await controller.create(7, { relatedProjectId: 8, kind: RelationKind.BLOCKS }, req);
    expect(access.assertCanModify).toHaveBeenCalledWith(2, expect.objectContaining({ id: 7 }));
    expect(access.assertRead).toHaveBeenCalledWith(2, 8);
    expect(service.create).toHaveBeenCalledWith(7, 8, RelationKind.BLOCKS);
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'project.relation_changed',
        nodeId: 7,
        owner: 1,
        changes: { relation: { from: null, to: { kind: 'blocks', projectId: 8, title: 'P8' } } },
      }),
    );
  });

  it('removing logs only a relation that existed, and names the other project only to someone who can read it', async () => {
    service.remove.mockResolvedValue(0);
    await controller.remove(7, 8, RelationKind.RELATED, req);
    expect(events.emit).not.toHaveBeenCalled();
    service.remove.mockResolvedValue(1);
    await controller.remove(7, 8, RelationKind.RELATED, req);
    expect(events.emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        changes: { relation: { from: { kind: 'related', projectId: 8, title: 'P8' }, to: null } },
      }),
    );
    access.level.mockResolvedValue(Access.NONE);
    await controller.remove(7, 9, RelationKind.RELATED, req);
    expect(events.emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        changes: { relation: { from: { kind: 'related', projectId: 9, title: null }, to: null } },
      }),
    );
    expect(nodes.findById).not.toHaveBeenCalledWith(9);
  });

  it('refuses without the right to edit the project (write-only grant)', async () => {
    access.assertCanModify.mockRejectedValue(new ForbiddenException());
    await expect(controller.create(7, { relatedProjectId: 8, kind: RelationKind.RELATED }, req)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(controller.remove(7, 8, RelationKind.RELATED, req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('refuses to link to a project the user cannot read', async () => {
    access.assertRead.mockImplementation(async (_u: number, id: number) => {
      if (id === 8) throw new ForbiddenException();
    });
    await expect(controller.create(7, { relatedProjectId: 8, kind: RelationKind.RELATED }, req)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.create).not.toHaveBeenCalled();
  });

  it('only links projects: a task on either end is refused', async () => {
    await expect(controller.create(7, { relatedProjectId: 20, kind: RelationKind.RELATED }, req)).rejects.toThrow(
      'A project can only be related to another project',
    );
    await expect(
      controller.create(20, { relatedProjectId: 8, kind: RelationKind.RELATED }, req),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.findAll(20, req)).rejects.toBeInstanceOf(NotFoundException);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('refuses a project related to itself, and a dependency cycle', async () => {
    await expect(controller.create(7, { relatedProjectId: 7, kind: RelationKind.RELATED }, req)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    service.wouldCreateCycle.mockResolvedValue(true);
    await expect(controller.create(7, { relatedProjectId: 8, kind: RelationKind.BLOCKED_BY }, req)).rejects.toThrow(
      /cycle/,
    );
    expect(service.wouldCreateCycle).toHaveBeenCalledWith(8, 7);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('removing a subtask kind is refused (projects have none)', async () => {
    await expect(controller.remove(7, 8, RelationKind.SUBTASK, req)).rejects.toBeInstanceOf(BadRequestException);
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('lists only relations whose other project the user can read', async () => {
    service.findByTask.mockResolvedValue([
      { id: 1, node: { id: 7 }, relatedNode: { id: 8 } },
      { id: 2, node: { id: 9 }, relatedNode: { id: 7 } },
    ]);
    access.level.mockImplementation(async (_u: number, id: number) => (id === 8 ? Access.READ : Access.NONE));
    const res = await controller.findAll(7, req);
    expect(access.assertRead).toHaveBeenCalledWith(2, 7);
    expect(res.map((r) => r.id)).toEqual([1]);
  });

  it('the DTO accepts every project kind but not subtask', async () => {
    const errors = async (kind: string) =>
      (await validate(plainToInstance(AddProjectRelationDto, { relatedProjectId: 8, kind }))).length;
    expect(await errors('blocks')).toBe(0);
    expect(await errors('duplicate_of')).toBe(0);
    expect(await errors('subtask')).toBeGreaterThan(0);
  });
});
