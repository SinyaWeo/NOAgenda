import type { DomainEvents } from '../../../common/domain-events';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { QueryFailedError } from 'typeorm';
import { TaskRelationController } from '../task-relation.controller';
import { TaskRelationService } from '../task-relation.service';
import type { TaskRelation } from '../task-relation.entity';
import { RelationKind } from '../task-relation.entity';
import type { NodeAccessService } from '../../node/node-access.service';
import { Access } from '../../node/node-access.service';
import type { TaskService } from '../../task/task.service';
import { NodeType } from '../../node/node.entity';
import { asMock, authReq, invalid, locksGranted, type Mocks } from '../../../common/__tests__/test-utils';

const req = authReq(2);

describe('TaskRelationController', () => {
  let service: Mocks;
  let tasks: Mocks;
  let access: Mocks;
  let controller: TaskRelationController;
  let events: Mocks;

  beforeEach(() => {
    service = {
      findByTask: jest.fn(async () => []),
      create: jest.fn(async () => ({ id: 1 })),
      remove: jest.fn(),
      wouldCreateCycle: jest.fn(async () => false),
    };
    tasks = { findById: jest.fn(async (id: number) => ({ id, type: NodeType.TASK })) };
    access = {
      assertRead: jest.fn(),
      assertWrite: jest.fn(),
      level: jest.fn(async () => Access.READ),
      archivedRoot: jest.fn(async () => null),
    };
    controller = new TaskRelationController(
      asMock<TaskRelationService>(service),
      asMock<TaskService>(tasks),
      asMock<NodeAccessService>(access),
      asMock<DomainEvents>((events = { emit: jest.fn() })),
    );
  });

  it('findAll 404 on missing task', async () => {
    tasks.findById.mockResolvedValue(null);
    await expect(controller.findAll(7, req)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('findAll asserts read on the task', async () => {
    await controller.findAll(7, req);
    expect(access.assertRead).toHaveBeenCalledWith(2, 7);
  });

  it('findAll hides archived other ends, except those in the same archive', async () => {
    service.findByTask.mockResolvedValue([
      { id: 1, node: { id: 7 }, relatedNode: { id: 8 } },
      { id: 2, node: { id: 7 }, relatedNode: { id: 9 } },
    ]);
    const root = (id: number) => ({ id, type: 'project', title: 'P' });
    access.archivedRoot.mockImplementation(async (id: number) => (id === 8 ? root(50) : null));
    expect((await controller.findAll(7, req)).map((r) => r.id)).toEqual([2]);
    access.archivedRoot.mockImplementation(async (id: number) => (id === 8 || id === 7 ? root(50) : null));
    expect((await controller.findAll(7, req)).map((r) => r.id)).toEqual([1, 2]);
  });

  it('findAll hides relations whose other end the user cannot read', async () => {
    const rels = [
      { id: 1, node: { id: 7 }, relatedNode: { id: 8 } },
      { id: 2, node: { id: 9 }, relatedNode: { id: 7 } },
      { id: 3, node: { id: 7 }, relatedNode: { id: 10 } },
    ];
    service.findByTask.mockResolvedValue(rels);
    access.level.mockImplementation(async (_u: number, id: number) =>
      id === 8 ? Access.WRITE : id === 9 ? Access.READ : Access.NONE,
    );
    const res = await controller.findAll(7, req);
    expect(res.map((r) => r.id)).toEqual([1, 2]);
    expect(access.level).toHaveBeenCalledWith(2, 8);
    expect(access.level).toHaveBeenCalledWith(2, 9);
    expect(access.level).toHaveBeenCalledWith(2, 10);
  });

  it('findAll skips relations missing the other node', async () => {
    service.findByTask.mockResolvedValue([{ id: 1, node: { id: 7 } }]);
    await expect(controller.findAll(7, req)).resolves.toEqual([]);
  });

  it('refuses to relate a task to itself, before any lookup or write', async () => {
    await expect(controller.create(7, { relatedTaskId: 7, kind: RelationKind.RELATED }, req)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      controller.create(invalid<number>('7'), { relatedTaskId: 7, kind: RelationKind.RELATED }, req),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('create asserts write on source and read on the related task', async () => {
    await controller.create(7, { relatedTaskId: 8, kind: RelationKind.BLOCKS }, req);
    expect(access.assertWrite).toHaveBeenCalledWith(2, 7);
    expect(access.assertRead).toHaveBeenCalledWith(2, 8);
    expect(service.create).toHaveBeenCalledWith(7, 8, RelationKind.BLOCKS);
  });

  it('create refuses to link to a task the user cannot read', async () => {
    access.assertRead.mockRejectedValue(new ForbiddenException());
    await expect(controller.create(7, { relatedTaskId: 8, kind: RelationKind.RELATED }, req)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.create).not.toHaveBeenCalled();
  });

  it('create refuses when write is denied', async () => {
    access.assertWrite.mockRejectedValue(new ForbiddenException());
    await expect(controller.create(7, { relatedTaskId: 8, kind: RelationKind.RELATED }, req)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.create).not.toHaveBeenCalled();
  });

  it('create 404 on missing task', async () => {
    tasks.findById.mockResolvedValue(null);
    await expect(controller.create(7, { relatedTaskId: 8, kind: RelationKind.RELATED }, req)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('a project is not a task: 404 on the task end, 400 on the other end', async () => {
    tasks.findById.mockImplementation(async (id: number) => ({
      id,
      type: id === 9 ? NodeType.PROJECT : NodeType.TASK,
    }));
    await expect(controller.findAll(9, req)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.create(9, { relatedTaskId: 8, kind: RelationKind.RELATED }, req)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(controller.create(7, { relatedTaskId: 9, kind: RelationKind.RELATED }, req)).rejects.toThrow(
      'A task can only be related to another task',
    );
    await expect(controller.remove(9, 8, RelationKind.RELATED, req)).rejects.toBeInstanceOf(NotFoundException);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('create refuses a dependency that would close a loop, in either spelling', async () => {
    service.wouldCreateCycle.mockResolvedValue(true);
    await expect(controller.create(7, { relatedTaskId: 8, kind: RelationKind.BLOCKS }, req)).rejects.toThrow(
      'This dependency would create a cycle',
    );
    expect(service.wouldCreateCycle).toHaveBeenLastCalledWith(7, 8);
    await expect(controller.create(7, { relatedTaskId: 8, kind: RelationKind.BLOCKED_BY }, req)).rejects.toThrow(
      /cycle/,
    );
    expect(service.wouldCreateCycle).toHaveBeenLastCalledWith(8, 7);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('create does not run the cycle check for relations that do not order tasks', async () => {
    await controller.create(7, { relatedTaskId: 8, kind: RelationKind.RELATED }, req);
    expect(service.wouldCreateCycle).not.toHaveBeenCalled();
    expect(service.create).toHaveBeenCalled();
  });

  it('remove asserts write and passes kind and ids', async () => {
    await controller.remove(7, 8, RelationKind.BLOCKED_BY, req);
    expect(access.assertWrite).toHaveBeenCalledWith(2, 7);
    expect(service.remove).toHaveBeenCalledWith(7, 8, RelationKind.BLOCKED_BY);
  });

  const removedValue = () =>
    (events.emit.mock.calls[0][0] as { changes: { relation: { from: unknown } } }).changes.relation.from;

  it('remove logs a relation that existed, with the title of a task the user can read', async () => {
    service.remove.mockResolvedValue(1);
    tasks.findById.mockImplementation(async (id: number) => ({ id, type: NodeType.TASK, title: `T${id}` }));
    await controller.remove(7, 8, RelationKind.RELATED, req);
    expect(removedValue()).toEqual({ kind: 'related', taskId: 8, title: 'T8' });
  });

  it('remove never reveals the title of a task the user cannot see, and logs nothing that was not there', async () => {
    tasks.findById.mockImplementation(async (id: number) => ({ id, type: NodeType.TASK, title: `T${id}` }));
    access.level.mockResolvedValue(Access.NONE);
    service.remove.mockResolvedValue(0);
    await expect(controller.remove(7, 153, RelationKind.RELATED, req)).resolves.toBeUndefined();
    expect(events.emit).not.toHaveBeenCalled();
    expect(tasks.findById).not.toHaveBeenCalledWith(153);
    service.remove.mockResolvedValue(1);
    await controller.remove(7, 153, RelationKind.RELATED, req);
    expect(removedValue()).toEqual({ kind: 'related', taskId: 153, title: null });
    expect(tasks.findById).not.toHaveBeenCalledWith(153);
  });

  it('remove blocked when write denied', async () => {
    access.assertWrite.mockRejectedValue(new ForbiddenException());
    await expect(controller.remove(7, 8, RelationKind.RELATED, req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.remove).not.toHaveBeenCalled();
  });
});

describe('TaskRelationService', () => {
  let repo: Mocks;
  let svc: TaskRelationService;
  beforeEach(() => {
    repo = {
      find: jest.fn(async () => []),
      create: jest.fn((x: object) => x),
      save: jest.fn(async (x: object) => ({ id: 1, ...x })),
      delete: jest.fn(async () => ({ affected: 0 })),
      existsBy: jest.fn(async () => false),
    };
    const manager = { query: locksGranted(), getRepository: () => repo };
    Object.assign(repo, {
      manager: { transaction: async (_level: string, work: (m: object) => unknown) => work(manager) },
    });
    svc = new TaskRelationService(asMock<Repository<TaskRelation>>(repo));
  });

  it('findByTask matches either end of the relation', async () => {
    await svc.findByTask(7);
    expect(repo.find).toHaveBeenCalledWith({
      where: [{ node: { id: 7 } }, { relatedNode: { id: 7 } }],
      relations: { node: true, relatedNode: true },
    });
  });

  it('create saves node, related node and kind', async () => {
    await svc.create(7, 8, RelationKind.SUBTASK);
    expect(repo.create).toHaveBeenCalledWith({ node: { id: 7 }, relatedNode: { id: 8 }, kind: 'subtask' });
    expect(repo.save).toHaveBeenCalled();
  });

  it('create refuses a relation that is there already, told from the other end', async () => {
    repo.existsBy.mockResolvedValue(true);
    await expect(svc.create(7, 8, RelationKind.BLOCKS)).rejects.toBeInstanceOf(ConflictException);
    expect(repo.existsBy).toHaveBeenCalledWith({ node: { id: 8 }, relatedNode: { id: 7 }, kind: 'blocked_by' });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('remove takes it away whichever end it was made from, and says how many rows went', async () => {
    repo.delete.mockResolvedValueOnce({ affected: 1 });
    await expect(svc.remove(7, 8, RelationKind.DUPLICATE_OF)).resolves.toBe(1);
    repo.delete.mockResolvedValue({});
    await expect(svc.remove(7, 8, RelationKind.DUPLICATE_OF)).resolves.toBe(0);
    expect(repo.delete).toHaveBeenCalledWith({ node: { id: 7 }, relatedNode: { id: 8 }, kind: 'duplicate_of' });
    expect(repo.delete).toHaveBeenCalledWith({ node: { id: 8 }, relatedNode: { id: 7 }, kind: 'duplicated_by' });
  });

  it('a duplicate relation is a 409, not a raw database error', async () => {
    repo.save.mockRejectedValue(
      Object.assign(new QueryFailedError('INSERT', [], new Error('dup')), { driverError: { code: 'ER_DUP_ENTRY' } }),
    );
    await expect(svc.create(7, 8, RelationKind.RELATED)).rejects.toBeInstanceOf(ConflictException);
  });

  describe('dependencies', () => {
    type Row = { node: { id: number }; relatedNode: { id: number }; kind: RelationKind };
    const rel = (a: number, kind: RelationKind, b: number): Row => ({ node: { id: a }, relatedNode: { id: b }, kind });
    /** A fake find() that understands the In(...) where-clauses the service uses. */
    function graph(rows: Row[]) {
      const ids = (v: unknown) => (v as { value: number[] }).value;
      repo.find.mockImplementation(async ({ where }: { where: Record<string, unknown> | Record<string, unknown>[] }) =>
        rows.filter((r) =>
          (Array.isArray(where) ? where : [where]).some((w) => {
            const node = w.node as { id: unknown } | undefined;
            const related = w.relatedNode as { id: unknown } | undefined;
            const kinds = w.kind && typeof w.kind === 'object' ? ids(w.kind) : [w.kind];
            return (
              (!node || ids(node.id).includes(r.node.id)) &&
              (!related || ids(related.id).includes(r.relatedNode.id)) &&
              kinds.includes(r.kind)
            );
          }),
        ),
      );
    }

    it('wouldCreateCycle follows blocks and blocked_by alike', async () => {
      // 1 -> 2 (blocks), 2 -> 3 (3 blocked_by 2), 3 -> 4 (blocks); 5 is only "related" to 1.
      graph([
        rel(1, RelationKind.BLOCKS, 2),
        rel(3, RelationKind.BLOCKED_BY, 2),
        rel(3, RelationKind.BLOCKS, 4),
        rel(5, RelationKind.RELATED, 1),
      ]);
      expect(await svc.wouldCreateCycle(2, 1)).toBe(true); // direct loop
      expect(await svc.wouldCreateCycle(4, 1)).toBe(true); // 1 -> 2 -> 3 -> 4 -> 1
      expect(await svc.wouldCreateCycle(1, 4)).toBe(false); // same direction is fine
      expect(await svc.wouldCreateCycle(1, 5)).toBe(false); // "related" does not order tasks
      expect(await svc.wouldCreateCycle(6, 6)).toBe(true);
    });

    it('wouldCreateCycle terminates on data that already loops', async () => {
      graph([rel(1, RelationKind.BLOCKS, 2), rel(2, RelationKind.BLOCKS, 1)]);
      expect(await svc.wouldCreateCycle(3, 1)).toBe(false);
    });

    it('dependenciesTouching finds dependency kinds with either end among the given tasks', async () => {
      graph([
        rel(1, RelationKind.BLOCKS, 2),
        rel(1, RelationKind.RELATED, 2),
        rel(7, RelationKind.BLOCKED_BY, 1),
        rel(8, RelationKind.BLOCKS, 9),
      ]);
      const rows = await svc.dependenciesTouching([1]);
      expect(rows).toEqual([rel(1, RelationKind.BLOCKS, 2), rel(7, RelationKind.BLOCKED_BY, 1)]);
      expect(await svc.dependenciesTouching([])).toEqual([]);
    });
  });
});
