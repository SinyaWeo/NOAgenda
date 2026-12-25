import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { asMock, authReq } from '../../../common/__tests__/test-utils';
import { Activity } from '../../activity/activity.entity';
import { NodeType, Node } from '../../node/node.entity';
import { MAX_CHECKLIST_ITEMS, ChecklistItem } from '../checklist-item.entity';
import { ChecklistItemController } from '../checklist-item.controller';
import {
  CHECKLIST_FULL,
  ChecklistItemService,
  ITEM_CHANGED,
  NOT_A_CHECKLIST,
  ORDER_MISMATCH,
} from '../checklist-item.service';

type Row = Pick<ChecklistItem, 'id' | 'nodeId' | 'title' | 'done' | 'position'> & { doneAt?: Date | null };

/** An in-memory `checklist_items` table behind the repository methods the service uses. */
function fakeRepo(rows: Row[]) {
  const match = (r: Row, where: Partial<Row>) => Object.entries(where).every(([k, v]) => r[k as keyof Row] === v);
  let next = 100;
  const repo = {
    find: jest.fn(async ({ where }: { where: Partial<Row> }) =>
      rows.filter((r) => match(r, where)).sort((a, b) => a.position - b.position || a.id - b.id),
    ),
    findOne: jest.fn(async ({ where }: { where: Partial<Row> }) => {
      const list = rows.filter((r) => match(r, where)).sort((a, b) => b.position - a.position);
      return list[0] ?? null;
    }),
    findOneBy: jest.fn(async (where: Partial<Row>) => rows.find((r) => match(r, where)) ?? null),
    countBy: jest.fn(async (where: Partial<Row>) => rows.filter((r) => match(r, where)).length),
    create: jest.fn((x: Partial<Row>) => x),
    save: jest.fn(async (x: Row) => {
      if (!x.id) {
        x.id = next++;
        rows.push(x);
      }
      return x;
    }),
    delete: jest.fn(async (where: Partial<Row>) => {
      for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1);
    }),
    update: jest.fn(async (where: Partial<Row>, set: Partial<Row>) => {
      for (const r of rows) if (match(r, where)) Object.assign(r, set);
    }),
    manager: {} as { transaction?: jest.Mock },
  };
  // The task as it is once locked.
  const locked = { findOne: jest.fn(async (): Promise<object | null> => ({ id: 5, isChecklist: true })) };
  const m = { getRepository: (e: unknown) => (e === ChecklistItem ? repo : locked) };
  repo.manager.transaction = jest.fn(async (...args: unknown[]) => (args.at(-1) as (m: object) => unknown)(m));
  return { repo, locked };
}

const item = (id: number, nodeId: number, title: string, done = false, position = id): Row => ({
  id,
  nodeId,
  title,
  done,
  position,
});

function build(opts: { rows?: Row[]; task?: Partial<Node> | null; read?: boolean; write?: boolean } = {}) {
  const rows = opts.rows ?? [item(1, 5, 'Water'), item(2, 5, 'Read'), item(3, 6, 'Other task')];
  const { repo, locked } = fakeRepo(rows);
  const service = new ChecklistItemService(asMock(repo));
  const task =
    opts.task === null
      ? null
      : ({ id: 5, type: NodeType.TASK, title: 'Evening', isChecklist: true, createdBy: 3, ...opts.task } as Node);
  const access = {
    // Someone who cannot see the task gets 404, a reader without write access 403.
    assertRead: jest.fn(async () => {
      if (opts.read === false) throw new NotFoundException();
    }),
    assertWrite: jest.fn(async () => {
      if (opts.read === false) throw new NotFoundException();
      if (opts.write === false) throw new ForbiddenException();
    }),
  };
  const nodes = { findById: jest.fn(async () => task) };
  const events = { emit: jest.fn() };
  const controller = new ChecklistItemController(service, asMock(nodes), asMock(access), asMock(events));
  return { controller, service, rows, events, access, locked };
}

const req = authReq(3);

describe('ChecklistItemController', () => {
  it('lists the items of the task in order', async () => {
    const { controller } = build();
    expect((await controller.findAll(5, req)).map((i) => i.title)).toEqual(['Water', 'Read']);
  });

  it('a user who cannot see the task gets 404 for every endpoint', async () => {
    const { controller } = build({ read: false });
    await expect(controller.findAll(5, req)).rejects.toThrow(NotFoundException);
    await expect(controller.add(5, { title: 'x' }, req)).rejects.toThrow(NotFoundException);
    await expect(controller.update(5, 1, { done: true }, req)).rejects.toThrow(NotFoundException);
    await expect(controller.remove(5, 1, req)).rejects.toThrow(NotFoundException);
  });

  it('a read-only user can list but not change anything', async () => {
    const { controller, rows } = build({ write: false });
    await expect(controller.findAll(5, req)).resolves.toHaveLength(2);
    await expect(controller.add(5, { title: 'x' }, req)).rejects.toThrow(ForbiddenException);
    await expect(controller.update(5, 1, { done: true }, req)).rejects.toThrow(ForbiddenException);
    await expect(controller.remove(5, 1, req)).rejects.toThrow(ForbiddenException);
    await expect(controller.reorder(5, { ids: [2, 1] }, req)).rejects.toThrow(ForbiddenException);
    expect(rows.find((r) => r.id === 1)?.done).toBe(false);
  });

  it('an item of another task answers 404 and is left alone', async () => {
    const { controller, rows } = build();
    await expect(controller.update(5, 3, { done: true }, req)).rejects.toThrow(NotFoundException);
    await expect(controller.remove(5, 3, req)).rejects.toThrow(NotFoundException);
    expect(rows.find((r) => r.id === 3)).toMatchObject({ done: false });
  });

  it('a project or a missing task is 404; a text task has no checklist to change', async () => {
    await expect(build({ task: { type: NodeType.PROJECT } }).controller.findAll(5, req)).rejects.toThrow(
      NotFoundException,
    );
    await expect(build({ task: null }).controller.findAll(5, req)).rejects.toThrow(NotFoundException);
    await expect(build({ task: { isChecklist: false } }).controller.add(5, { title: 'x' }, req)).rejects.toThrow(
      NOT_A_CHECKLIST,
    );
  });

  it('adds at the end and reports the counts', async () => {
    const { controller, events } = build();
    const result = await controller.add(5, { title: '  Walk ' }, req);
    expect(result).toMatchObject({
      item: { title: 'Walk', position: 3, done: false },
      done: 0,
      total: 3,
      allDone: false,
    });
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'task.checklist_changed',
        nodeId: 5,
        auditOnly: true,
        changes: { item: { from: null, to: 'Walk' } },
      }),
    );
  });

  it(`refuses more than ${MAX_CHECKLIST_ITEMS} items`, async () => {
    const rows = Array.from({ length: MAX_CHECKLIST_ITEMS }, (_, i) => item(i + 1, 5, `i${i}`));
    await expect(build({ rows }).controller.add(5, { title: 'one more' }, req)).rejects.toThrow(CHECKLIST_FULL);
  });

  it('ticking the last item says allDone, records when, and is logged with the tick', async () => {
    const { controller, events } = build({ rows: [item(1, 5, 'Water', true), item(2, 5, 'Read')] });
    const result = await controller.update(5, 2, { done: true }, req);
    expect(result).toMatchObject({ done: 2, total: 2, allDone: true });
    expect(result.item?.doneAt).toBeInstanceOf(Date);
    expect(events.emit.mock.calls[0][0].changes).toEqual({
      item: { from: 'Read', to: 'Read' },
      done: { from: false, to: true },
    });
    const untick = await controller.update(5, 2, { done: false }, req);
    expect(untick).toMatchObject({ allDone: false, item: { doneAt: null } });
  });

  it('moving an item is not logged; removing one is', async () => {
    const { controller, events } = build();
    await controller.update(5, 1, { position: 9 }, req);
    expect(events.emit).not.toHaveBeenCalled();
    const result = await controller.remove(5, 1, req);
    expect(result).toMatchObject({ item: null, total: 1 });
    expect(events.emit.mock.calls[0][0].changes).toEqual({ item: { from: 'Water', to: null } });
  });

  it('reorders when every item is listed once, and refuses anything else', async () => {
    const { controller } = build();
    expect((await controller.reorder(5, { ids: [2, 1] }, req)).map((i) => i.title)).toEqual(['Read', 'Water']);
    for (const ids of [[1], [1, 1], [1, 3], [1, 2, 2]]) {
      await expect(controller.reorder(5, { ids }, req)).rejects.toThrow(ORDER_MISMATCH);
    }
  });

  it('a text task is not a checklist: writes are a bad request', async () => {
    const { controller } = build({ task: { isChecklist: false } });
    await expect(controller.update(5, 1, { done: true }, req)).rejects.toThrow(BadRequestException);
  });
});

describe('ChecklistItemService while the list is being turned into text', () => {
  it('adds, ticks and removes nothing once the task is text', async () => {
    const { service, rows, locked } = build();
    locked.findOne.mockResolvedValue({ id: 5, isChecklist: false });
    await expect(service.add(5, { title: 'late' })).rejects.toThrow(NOT_A_CHECKLIST);
    await expect(service.update(5, 1, { done: true })).rejects.toThrow(NOT_A_CHECKLIST);
    await expect(service.remove(5, 1)).rejects.toThrow(NOT_A_CHECKLIST);
    expect(rows.map((r) => [r.id, r.done])).toEqual([
      [1, false],
      [2, false],
      [3, false],
    ]);
  });

  it('an item removed meanwhile is a missing one, and does not come back', async () => {
    const { service, rows } = build();
    await expect(service.update(5, 99, { done: true })).rejects.toBeInstanceOf(NotFoundException);
    expect(rows).toHaveLength(3);
  });
});

describe('two changes of one item', () => {
  it('keeps what the change itself found, not what was read before', async () => {
    const { controller, events, rows, locked } = build();
    // Somebody else renames the item while this change waits for the task.
    locked.findOne.mockImplementation(async () => ((rows[0].title = 'Theirs'), { id: 5, isChecklist: true }));
    await controller.update(5, 1, { title: 'Agent' }, req);
    expect(events.emit.mock.calls[0][0]).toMatchObject({
      changes: { item: { from: 'Theirs', to: 'Agent' } },
      undo: { before: { title: 'Theirs' }, title: 'Agent' },
    });
    await controller.remove(5, 1, req);
    expect(events.emit.mock.calls[1][0]).toMatchObject({ undo: { before: { title: 'Theirs', position: 1 } } });
  });

  it('refuses one that started from another title', async () => {
    const { service, rows } = build();
    await expect(service.update(5, 1, { title: 'x', titleWas: 'Old' })).rejects.toThrow(ITEM_CHANGED);
    expect(rows[0].title).toBe('Water');
    await service.update(5, 1, { title: 'x', titleWas: 'Water' });
    expect(rows[0].title).toBe('x');
  });

  it('sorting and putting back lock the task, and leave one that is text by now alone', async () => {
    const { service, locked } = build();
    locked.findOne.mockResolvedValue({ id: 5, isChecklist: false });
    await expect(service.reorder(5, [2, 1])).rejects.toThrow(NOT_A_CHECKLIST);
  });
});

describe('ChecklistItemService.restore', () => {
  const kept = [
    { id: 11, title: 'one', position: 0, done: true, doneAt: '2027-01-01T10:00:00.000Z' },
    { id: 12, title: 'two', position: 1, done: false, doneAt: null },
  ];
  function setup(entry: object | null) {
    const items = {
      delete: jest.fn(async () => undefined),
      insert: jest.fn(async () => undefined),
      find: jest.fn(async () => kept),
    };
    const task = { findOne: jest.fn(async () => ({ id: 5, isChecklist: true })) };
    const activities = { findOneBy: jest.fn(async () => entry) };
    const manager: object = {
      getRepository: (e: unknown) => (e === Activity ? activities : e === Node ? task : items),
      transaction: jest.fn(async (_level: string, fn: (m: object) => unknown): Promise<unknown> => fn(manager)),
    };
    return { svc: new ChecklistItemService(asMock({ ...items, manager })), items, activities };
  }

  it('puts the items back with their ids and ticks, from an entry of the caller', async () => {
    const { svc, items, activities } = setup({ undoData: { checklist: kept } });
    await svc.restore(5, 77, 3);
    expect(activities.findOneBy).toHaveBeenCalledWith({ id: 77, nodeId: 5, actorId: 3, action: 'task.updated' });
    expect(items.delete).toHaveBeenCalledWith({ nodeId: 5 });
    expect(items.insert).toHaveBeenCalledWith([
      { ...kept[0], nodeId: 5, doneAt: new Date('2027-01-01T10:00:00.000Z') },
      { ...kept[1], nodeId: 5 },
    ]);
  });

  it('answers 404 for any other entry and leaves the items alone', async () => {
    for (const entry of [null, { undoData: null }, { undoData: { checklist: [] } }]) {
      const { svc, items } = setup(entry);
      await expect(svc.restore(5, 77, 3)).rejects.toBeInstanceOf(NotFoundException);
      expect(items.delete).not.toHaveBeenCalled();
    }
  });
});
