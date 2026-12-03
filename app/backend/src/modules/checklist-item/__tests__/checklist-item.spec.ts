import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { asMock, authReq } from '../../../common/__tests__/test-utils';
import { NodeType, type Node } from '../../node/node.entity';
import { MAX_CHECKLIST_ITEMS, type ChecklistItem } from '../checklist-item.entity';
import { ChecklistItemController, NOT_A_CHECKLIST } from '../checklist-item.controller';
import { CHECKLIST_FULL, ChecklistItemService, ORDER_MISMATCH } from '../checklist-item.service';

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
  repo.manager.transaction = jest.fn(async (fn: (m: object) => unknown) => fn({ getRepository: () => repo }));
  return repo;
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
  const repo = fakeRepo(rows);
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
  return { controller, rows, events, access };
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
