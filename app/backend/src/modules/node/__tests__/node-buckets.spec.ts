import { BadRequestException } from '@nestjs/common';
import { asMock, listsNothing, locksGranted } from '../../../common/__tests__/test-utils';
import { NodeService } from '../node.service';
import type { Node } from '../node.entity';
import { NodeStatus, NodeType } from '../node.entity';
import { TaskAssignee } from '../../task-assignee/task-assignee.entity';
import { TaskLabel } from '../../task-label/task-label.entity';
import { KanbanBucket } from '../../kanban-bucket/kanban-bucket.entity';

const project = { id: 10, type: NodeType.PROJECT, name: 'P', parentId: null, ownerId: 3 } as Node;
const other = { id: 20, type: NodeType.PROJECT, name: 'Q', parentId: null, ownerId: 3 } as Node;
const task = (over: Partial<Node> = {}) =>
  ({ id: 5, type: NodeType.TASK, title: 'T', parentId: 10, status: NodeStatus.OPEN, ...over }) as Node;
const bucket = (over: Partial<KanbanBucket>) =>
  ({ id: 1, projectId: 10, title: 'B', status: NodeStatus.OPEN, position: 0, ...over }) as KanbanBucket;

function build(nodes: Node[], buckets: KanbanBucket[] = []) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const qb: Record<string, jest.Mock> = {};
  for (const k of ['update', 'set', 'where', 'andWhere']) qb[k] = jest.fn(() => qb);
  qb.execute = jest.fn(async () => undefined);
  const bucketRepo = {
    findOne: jest.fn(async ({ where }: { where: { id: number } }) => buckets.find((b) => b.id === where.id) ?? null),
    find: jest.fn(async ({ where }: { where: { projectId: number } }) =>
      buckets.filter((b) => b.projectId === where.projectId),
    ),
    insert: jest.fn(async () => undefined),
    delete: jest.fn(async () => undefined),
  };
  const query = jest.fn(async (sql?: string, _params?: unknown[]): Promise<unknown[]> =>
    String(sql).includes('language') ? [{ language: 'cs' }] : [],
  );
  const nodeRepo = {
    ...listsNothing(),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 99, ...x })),
    update: jest.fn(async () => ({})),
    findOne: jest.fn(async ({ where }: { where: { id: number } }) => byId.get(where.id) ?? null),
    find: jest.fn(async () => nodes),
    manager: {
      query,
      getRepository: jest.fn(() => bucketRepo),
      createQueryBuilder: jest.fn(() => qb),
      transaction: jest.fn(async (_level: string, fn: (m: object) => unknown): Promise<unknown> =>
        fn({
          query: locksGranted((sql, params) => query(sql, params)),
          getRepository: (entity: unknown): object => (entity === KanbanBucket ? bucketRepo : nodeRepo),
          createQueryBuilder: () => qb,
        }),
      ),
    },
  };
  const translator = { t: jest.fn((lang: string, key: string) => `${lang}:${key}`) };
  const svc = new NodeService(asMock(nodeRepo), asMock({ emit: jest.fn() }), asMock(translator));
  return { svc, nodeRepo, bucketRepo, qb };
}

describe('NodeService kanban buckets', () => {
  it('a new project gets one bucket per status in its creator’s language', async () => {
    const { svc, bucketRepo, nodeRepo } = build([]);
    await svc.create({ type: NodeType.PROJECT, name: 'New', ownerId: 3 }, 3);
    expect(nodeRepo.manager.query).toHaveBeenCalledWith(expect.stringContaining('language'), [3]);
    expect(bucketRepo.insert).toHaveBeenCalledWith([
      { projectId: 99, status: NodeStatus.OPEN, position: 0, title: 'cs:kanban.default.open' },
      { projectId: 99, status: NodeStatus.IN_PROGRESS, position: 1, title: 'cs:kanban.default.in_progress' },
      { projectId: 99, status: NodeStatus.DONE, position: 2, title: 'cs:kanban.default.done' },
    ]);
  });

  it('a task does not seed buckets', async () => {
    const { svc, bucketRepo } = build([project]);
    await svc.create({ type: NodeType.TASK, title: 'x', parentId: 10 });
    expect(bucketRepo.insert).not.toHaveBeenCalled();
  });

  it('placing a task in a bucket gives it the bucket’s status', async () => {
    const { svc, nodeRepo } = build([project, task()], [bucket({ id: 2, status: NodeStatus.DONE })]);
    await svc.update(5, { bucketId: 2 });
    expect(nodeRepo.update).toHaveBeenCalledWith(5, expect.objectContaining({ bucketId: 2, status: NodeStatus.DONE }));
  });

  it('refuses a bucket of another project, and a status that contradicts the bucket', async () => {
    const { svc, nodeRepo } = build(
      [project, other, task()],
      [bucket({ id: 2, projectId: 20 }), bucket({ id: 3, status: NodeStatus.DONE })],
    );
    await expect(svc.update(5, { bucketId: 2 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update(5, { bucketId: 404 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update(5, { bucketId: 3, status: NodeStatus.OPEN })).rejects.toBeInstanceOf(BadRequestException);
    expect(nodeRepo.update).not.toHaveBeenCalled();
  });

  it('a bucket is checked against the project the task is moving to', async () => {
    const { svc, nodeRepo } = build([project, other, task()], [bucket({ id: 2, projectId: 20 })]);
    await svc.update(5, { parentId: 20, bucketId: 2 });
    expect(nodeRepo.update).toHaveBeenCalledWith(5, expect.objectContaining({ parentId: 20, bucketId: 2 }));
  });

  it('a status change releases a bucket that no longer matches', async () => {
    const { svc, qb } = build([project, task({ bucketId: 1 })], [bucket({ id: 1 })]);
    await svc.update(5, { status: NodeStatus.DONE });
    expect(qb.set).toHaveBeenCalledWith({ bucketId: null });
    expect(qb.execute).toHaveBeenCalled();
  });

  it('an update without a status change leaves buckets alone', async () => {
    const { svc, qb } = build([project, task({ bucketId: 1 })], [bucket({ id: 1 })]);
    await svc.update(5, { title: 'Renamed' });
    expect(qb.execute).not.toHaveBeenCalled();
  });

  it('changing parent or moving takes the task out of its bucket', async () => {
    const { svc, nodeRepo } = build([project, other, task({ bucketId: 1 })], [bucket({ id: 1 })]);
    await svc.update(5, { parentId: 20 });
    expect(nodeRepo.update).toHaveBeenCalledWith(5, expect.objectContaining({ parentId: 20, bucketId: null }));
    await svc.move(5, 20);
    expect(nodeRepo.update).toHaveBeenLastCalledWith(5, { parentId: 20, bucketId: null, inbox: false });
    await svc.move(5, null);
    expect(nodeRepo.update).toHaveBeenLastCalledWith(5, { parentId: null, bucketId: null });
  });

  it('moving into a project or completing takes an Inbox task out of the Inbox; other edits keep it there', async () => {
    const inboxTask = () => task({ parentId: null, inbox: true });
    let b = build([project, inboxTask()]);
    await b.svc.update(5, { title: 'Renamed' });
    expect(b.nodeRepo.update).toHaveBeenLastCalledWith(5, { title: 'Renamed' });
    b = build([project, inboxTask()]);
    await b.svc.update(5, { parentId: 10 });
    expect(b.nodeRepo.update).toHaveBeenCalledWith(5, expect.objectContaining({ parentId: 10, inbox: false }));
    b = build([project, inboxTask()]);
    await b.svc.update(5, { status: NodeStatus.DONE });
    expect(b.nodeRepo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ status: NodeStatus.DONE, inbox: false }),
    );
  });

  it('bulk updates never place tasks in a bucket', async () => {
    const { svc, nodeRepo } = build([project, task()], [bucket({ id: 1 })]);
    await svc.updateMany([5], { bucketId: 1, priority: 2 });
    expect(nodeRepo.update).toHaveBeenCalledWith([5], { priority: 2 });
  });

  it('a duplicated project copies the original’s buckets', async () => {
    const { svc, bucketRepo } = build(
      [project],
      [
        bucket({ id: 1, title: 'Backlog' }),
        bucket({ id: 2, title: 'Shipped', status: NodeStatus.DONE, position: 1, limit: 3 }),
      ],
    );
    await svc.duplicate(10, 3);
    expect(bucketRepo.delete).toHaveBeenCalledWith({ projectId: 99 });
    expect(bucketRepo.insert).toHaveBeenLastCalledWith([
      { projectId: 99, title: 'Backlog', status: NodeStatus.OPEN, position: 0, limit: undefined },
      { projectId: 99, title: 'Shipped', status: NodeStatus.DONE, position: 1, limit: 3 },
    ]);
  });
});

describe('NodeService.duplicate attribution', () => {
  it('a copy of a shared project is owned and created by whoever copies it, not by the original author', async () => {
    const { svc, nodeRepo } = build([{ ...project, ownerId: 3, createdBy: 3 } as Node]);
    await svc.duplicate(10, 8);
    expect(nodeRepo.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'P (copy)', ownerId: 8, createdBy: 8 }));
  });
});

describe('NodeService.duplicate of a task', () => {
  function buildTask(over: Partial<Node>) {
    const b = build([project, task(over)]);
    const inserted = new Map<unknown, unknown>();
    const repoOf = (entity: unknown) =>
      entity === TaskLabel || entity === TaskAssignee
        ? {
            find: jest.fn(async () => [{ label: { id: 7 } }, { label: { id: 8 } }]),
            insert: jest.fn(async (x: unknown) => inserted.set(entity, x)),
          }
        : b.nodeRepo;
    b.nodeRepo.manager.transaction.mockImplementation(async (_level, fn) =>
      fn({ query: locksGranted(), getRepository: repoOf }),
    );
    return { ...b, inserted };
  }

  it('starts open and undone, with the labels, assigned to whoever copies it', async () => {
    const { svc, nodeRepo, inserted } = buildTask({
      status: NodeStatus.DONE,
      percentDone: 70,
      bucketId: 4,
      isArchived: true,
      inbox: true,
      createdBy: 3,
    });
    await svc.duplicate(5, 8);
    expect(nodeRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'T (copy)',
        status: NodeStatus.OPEN,
        percentDone: 0,
        bucketId: null,
        isArchived: false,
        inbox: false,
      }),
    );
    expect(inserted.get(TaskAssignee)).toEqual({ node: { id: 99 }, user: { id: 8 } });
    expect(inserted.get(TaskLabel)).toEqual([7, 8].map((id) => ({ node: { id: 99 }, label: { id } })));
  });

  it('a long name is cut so that the copy can be saved, never in the middle of a character', async () => {
    const { svc, nodeRepo } = buildTask({ title: 'x'.repeat(247) + '😀'.repeat(4) });
    await svc.duplicate(5, 3);
    const { title } = nodeRepo.save.mock.calls[0][0] as { title: string };
    expect(title).toBe(`${'x'.repeat(247)} (copy)`);
  });
});

describe('NodeService relative reminders', () => {
  it('a new due date recalculates reminders set relative to it, in their creator’s time zone', async () => {
    const { svc, nodeRepo } = build([project, task({ dueDate: new Date('2030-01-01T11:00:00Z') })]);
    nodeRepo.manager.query.mockImplementation(async (sql?: string) =>
      String(sql).includes('FROM task_reminders r')
        ? [
            {
              id: 7,
              daysBefore: 1,
              atTime: '09:00',
              dueDate: new Date('2030-02-10T11:00:00Z'),
              timezone: 'Europe/Prague',
            },
          ]
        : [],
    );
    await svc.update(5, { dueDate: new Date('2030-02-10T11:00:00Z') });
    const call = nodeRepo.manager.query.mock.calls.find(([sql]) => String(sql).includes('UPDATE task_reminders'));
    expect(call?.[1]?.[0]).toEqual(new Date('2030-02-09T08:00:00Z'));
    expect(call?.[1]?.[4]).toBe(7);
  });

  it('leaves reminders alone when the due date does not change', async () => {
    const { svc, nodeRepo } = build([project, task()]);
    await svc.update(5, { title: 'x' });
    expect(nodeRepo.manager.query.mock.calls.some(([sql]) => String(sql).includes('task_reminders'))).toBe(false);
  });

  it('moving a task also takes its subtasks out of buckets of the project they left', async () => {
    const { svc, nodeRepo, qb } = build([project, other, task(), task({ id: 6, parentId: 5 })]);
    nodeRepo.manager.query.mockImplementation(async (sql?: string, params?: unknown[]): Promise<unknown[]> => {
      if (String(sql).includes('WITH RECURSIVE')) return (params ?? []).map((start) => ({ start, projectId: 20 }));
      if (String(sql).includes('parentId IN')) return (params ?? []).includes(5) ? [{ id: 6 }] : [];
      return [];
    });
    await svc.move(5, 20);
    expect(qb.where).toHaveBeenCalledWith({ id: expect.objectContaining({ value: [6] }) });
    expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('kanban_buckets'), { projectId: 20 });
  });
});
