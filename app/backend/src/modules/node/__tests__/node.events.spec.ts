import { asMock, listsNothing, locksGranted } from '../../../common/__tests__/test-utils';
import { NodeService } from '../node.service';
import type { Node } from '../node.entity';
import { NodeStatus, NodeType, RepeatMode } from '../node.entity';

const task = (over: Partial<Node> = {}) =>
  ({
    id: 5,
    type: NodeType.TASK,
    title: 'Write docs',
    parentId: 10,
    createdBy: 3,
    parent: {},
    children: [],
    ...over,
  }) as Node;
const project = (over: Partial<Node> = {}) =>
  ({ id: 10, type: NodeType.PROJECT, name: 'Docs', parentId: null, ownerId: 3, ...over }) as Node;

type RepoMock = Record<'create' | 'save' | 'insert' | 'update' | 'findOne' | 'find', jest.Mock> & {
  manager: { transaction: jest.Mock; query: jest.Mock; createQueryBuilder: jest.Mock };
};

/** A query builder that accepts any chain (used to release kanban buckets after a status change). */
function chain(): Record<string, jest.Mock> {
  const qb: Record<string, jest.Mock> = {};
  for (const k of ['update', 'set', 'where', 'andWhere']) qb[k] = jest.fn(() => qb);
  qb.execute = jest.fn(async () => undefined);
  return qb;
}

function build(stored: Node[]) {
  const byId = new Map(stored.map((n) => [n.id, n]));
  const repo: RepoMock = {
    ...listsNothing(),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 99, ...x })),
    insert: jest.fn(async () => undefined), // a new project's columns
    update: jest.fn(async () => ({})),
    findOne: jest.fn(async ({ where }: { where: { id: number } }) => byId.get(where.id) ?? null),
    find: jest.fn(async () => stored),
    manager: {
      query: jest.fn(async () => []),
      createQueryBuilder: jest.fn(chain),
      transaction: jest.fn(async (_level: string, fn: (m: object) => unknown) =>
        // The same `query` as outside, also when a test replaces it.
        fn({
          query: locksGranted((...a) => repo.manager.query(...a)),
          getRepository: () => repo,
          createQueryBuilder: chain,
        }),
      ),
    },
  };
  const events = { emit: jest.fn() };
  return {
    svc: new NodeService(asMock(repo), asMock(events), asMock({ t: (_l: string, k: string) => k })),
    events,
    repo,
  };
}

describe('NodeService.update with the text the edit started from', () => {
  const edit = async (stored: string | null, was: string | undefined, text: string) => {
    const { svc, repo, events } = build([task({ description: stored as string })]);
    const saved = svc.update(5, { description: text }, 2, undefined, was);
    return { saved, repo, events };
  };

  it('is refused with the text it has now when somebody changed it since', async () => {
    const { saved, repo, events } = await edit('theirs', 'old', 'mine');
    await expect(saved).rejects.toMatchObject({ status: 409, response: { code: 'TEXT_CHANGED', current: 'theirs' } });
    expect(repo.update).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it.each([
    ['nobody changed it', 'old', 'old'],
    ['only line ends differ', 'a\r\nb', 'a\nb'],
    ['there was none', null, ''],
    ['they wrote the same', 'mine', 'old'],
    ['the client does not say', 'theirs', undefined],
  ])('is saved when %s', async (_name, stored, was) => {
    const { saved, repo } = await edit(stored, was, 'mine');
    await saved;
    expect(repo.update).toHaveBeenCalledWith(5, expect.objectContaining({ description: 'mine' }));
  });
});

describe('NodeService announces changes', () => {
  it('create: <type>.created with the node, its owner, and no relations', async () => {
    const { svc, events } = build([]);
    await svc.create({ type: NodeType.TASK, title: 'New', createdBy: 3, parentId: 10 });
    const e = events.emit.mock.calls[0][0];
    expect(e).toMatchObject({ name: 'task.created', nodeId: 99, owner: 3 });
    expect(e.data).not.toHaveProperty('parent');
    expect(e.data).not.toHaveProperty('children');
    expect(e).not.toHaveProperty('projectId'); // looked up later, once the node exists
  });

  it('update: <type>.updated; a project event names itself as the project and its owner', async () => {
    const { svc, events } = build([project()]);
    await svc.update(10, { name: 'Renamed' });
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'project.updated', nodeId: 10, projectId: 10, owner: 3 }),
    );
  });

  it('a subproject belongs to the owner of the project above it, whoever creates it', async () => {
    const { svc, repo } = build([project({ ownerId: 3 })]);
    Object.assign(repo.manager, { getRepository: () => ({ insert: jest.fn() }) }); // default buckets
    await svc.create({ type: NodeType.PROJECT, name: 'Sub', ownerId: 8, parentId: 10 }, 8);
    await svc.create({ type: NodeType.PROJECT, name: 'Top', ownerId: 8, parentId: null }, 8);
    expect(repo.save.mock.calls.map(([n]) => n.ownerId)).toEqual([3, 8]);
  });

  it('update of a missing node announces nothing', async () => {
    const { svc, events } = build([]);
    expect(await svc.update(404, { title: 'x' })).toBeNull();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('archive and move are updates', async () => {
    const { svc, events } = build([task(), project()]);
    await svc.archive(5);
    await svc.move(5, null);
    expect(events.emit.mock.calls.map((c) => c[0].name)).toEqual(['task.updated', 'task.updated']);
  });

  it('remove: announces <type>.deleted with the project it lived in, found before it vanished', async () => {
    const { svc, events } = build([task(), project()]);
    await svc.remove(5);
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'task.deleted',
        nodeId: 5,
        projectId: 10,
        data: expect.objectContaining({ title: 'Write docs' }),
      }),
    );
  });

  it('remove of a missing node announces nothing', async () => {
    const { svc, events } = build([]);
    await svc.remove(404);
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('projectIdOf climbs to the closest project, or null for a personal task', async () => {
    const { svc } = build([
      task({ parentId: 6 }),
      task({ id: 6, parentId: 10 }),
      project(),
      task({ id: 7, parentId: null }),
    ]);
    expect(await svc.projectIdOf(task({ parentId: 6 }))).toBe(10);
    expect(await svc.projectIdOf(task({ id: 7, parentId: null }))).toBeNull();
  });

  describe('reschedule (Gantt)', () => {
    const d = (s: string) => new Date(s);
    const two = () => [
      task({ id: 5, startDate: d('2026-12-01T12:00:00Z'), dueDate: d('2026-12-03T12:00:00Z') }),
      task({ id: 6, startDate: d('2026-12-04T12:00:00Z'), dueDate: d('2026-12-05T12:00:00Z') }),
    ];

    it('writes every task in one transaction, realigns reminders only where the due date moved, and announces each', async () => {
      const { svc, repo, events } = build(two());
      const inner = {
        query: jest.fn(async (_sql: string, _params?: unknown[]) => []),
        getRepository: () => repo,
        createQueryBuilder: chain,
      };
      repo.manager.transaction.mockImplementation(async (_level: string, fn: (m: object) => unknown) => fn(inner));
      await svc.reschedule(
        [
          { id: 5, startDate: d('2026-12-02T12:00:00Z'), dueDate: d('2026-12-04T12:00:00Z') },
          { id: 6, startDate: d('2026-12-05T12:00:00Z'), dueDate: d('2026-12-05T12:00:00Z') },
        ],
        3,
      );
      expect(repo.manager.transaction).toHaveBeenCalledTimes(1);
      expect(repo.update).toHaveBeenCalledWith(5, {
        startDate: d('2026-12-02T12:00:00Z'),
        dueDate: d('2026-12-04T12:00:00Z'),
      });
      expect(repo.update).toHaveBeenCalledWith(6, expect.objectContaining({ startDate: d('2026-12-05T12:00:00Z') }));
      // Relative reminders are looked up for task 5 only (6 kept its due date).
      const reminderLookups = inner.query.mock.calls.filter(([sql]) => String(sql).includes('task_reminders'));
      expect(reminderLookups.length).toBeGreaterThan(0);
      for (const [, params] of reminderLookups) expect(params).toEqual([5]);
      const emitted = events.emit.mock.calls.map((c) => c[0]);
      expect(emitted.map((e) => [e.name, e.nodeId, e.actorId])).toEqual([
        ['task.updated', 5, 3],
        ['task.updated', 6, 3],
      ]);
      expect(Object.keys(emitted[0].changes).sort()).toEqual(['dueDate', 'startDate']);
      expect(Object.keys(emitted[1].changes)).toEqual(['startDate']);
    });

    it('refuses a start after the due date, a task listed twice, or a missing task, before writing', async () => {
      const { svc, repo } = build(two());
      await expect(
        svc.reschedule([
          { id: 5, startDate: d('2026-12-09T12:00:00Z'), dueDate: d('2026-12-03T12:00:00Z') },
          { id: 6, startDate: null, dueDate: d('2026-12-03T12:00:00Z') },
        ]),
      ).rejects.toThrow(/start after/);
      await expect(
        svc.reschedule([
          { id: 5, startDate: null, dueDate: d('2026-12-03T12:00:00Z') },
          { id: 5, startDate: null, dueDate: d('2026-12-04T12:00:00Z') },
        ]),
      ).rejects.toThrow(/only once/);
      const { svc: one, repo: repo1 } = build([two()[0]]);
      await expect(
        one.reschedule([
          { id: 5, startDate: null, dueDate: d('2026-12-03T12:00:00Z') },
          { id: 404, startDate: null, dueDate: d('2026-12-03T12:00:00Z') },
        ]),
      ).rejects.toThrow(/Not Found/);
      expect(repo.update).not.toHaveBeenCalled();
      expect(repo1.update).not.toHaveBeenCalled();
    });
  });

  describe('repeating tasks', () => {
    const sqlCalls = (query: jest.Mock, fragment: string) =>
      query.mock.calls.filter(([sql]) => String(sql).includes(fragment)) as [string, unknown[]][];

    const repeating = (over: Partial<Node> = {}) =>
      task({
        status: NodeStatus.OPEN,
        dueDate: new Date('2030-01-10T09:00:00Z'),
        dueHasTime: true,
        repeatMode: RepeatMode.DEFAULT,
        repeatAfter: 7,
        ...over,
      });

    it('completing one reopens it with the next due date, and moves its reminders', async () => {
      const { svc, repo, events } = build([repeating()]);
      repo.manager.query = jest.fn(async (sql: string) =>
        sql.includes('daysBefore IS NULL') ? [{ id: 70, reminderDate: new Date('2030-01-09T08:00:00Z') }] : [],
      );
      await svc.update(5, { status: NodeStatus.DONE });
      expect(repo.update).toHaveBeenCalledWith(
        5,
        expect.objectContaining({ status: NodeStatus.OPEN, percentDone: 0, dueDate: new Date('2030-01-17T09:00:00Z') }),
      );
      expect(repo.update.mock.calls[0][1]).not.toHaveProperty('shiftDays');
      const [sql, params] = sqlCalls(repo.manager.query, 'UPDATE task_reminders')[0];
      expect(sql).toContain('UPDATE task_reminders');
      expect(params[0]).toEqual(new Date('2030-01-16T08:00:00Z'));
      expect(params.slice(-1)).toEqual([70]);
      expect(events.emit).toHaveBeenCalledWith(expect.objectContaining({ name: 'task.updated' }));
    });

    it('a non-repeating task just becomes done', async () => {
      const { svc, repo } = build([repeating({ repeatAfter: undefined })]);
      repo.manager.query = jest.fn();
      await svc.update(5, { status: NodeStatus.DONE });
      expect(repo.update).toHaveBeenCalledWith(5, { status: NodeStatus.DONE });
      expect(repo.manager.query).not.toHaveBeenCalled();
    });

    it('other updates to a repeating task are untouched', async () => {
      const { svc, repo } = build([repeating()]);
      await svc.update(5, { title: 'Renamed' });
      expect(repo.update).toHaveBeenCalledWith(5, { title: 'Renamed' });
    });

    it('leaves reminders alone when there was no due date to move them by', async () => {
      const { svc, repo } = build([repeating({ dueDate: undefined })]);
      repo.manager.query = jest.fn(async () => []);
      await svc.update(5, { status: NodeStatus.DONE });
      expect(sqlCalls(repo.manager.query, 'UPDATE task_reminders')).toHaveLength(0);
    });

    it('a series without a zone is counted in that of whoever completes it, which is then kept', async () => {
      // Due 09:00 in Prague on the Saturday before the clocks go forward (2030-03-31): a week later it is
      // still 09:00 in Prague, which is one hour earlier in UTC.
      const { svc, repo } = build([repeating({ dueDate: new Date('2030-03-30T08:00:00Z') })]);
      repo.manager.query = jest.fn(async (sql: string) =>
        sql.includes('FROM users') ? [{ timezone: 'Europe/Prague' }] : [],
      );
      await svc.update(5, { status: NodeStatus.DONE }, 9);
      expect(repo.update).toHaveBeenCalledWith(
        5,
        expect.objectContaining({
          dueDate: new Date('2030-04-06T07:00:00Z'),
          repeatZone: 'Europe/Prague',
          repeatAnchor: '2030-03-30T09:00',
        }),
      );
    });

    it('records every completion of a repeating task, who made it and for which due date', async () => {
      const { svc, repo } = build([repeating()]);
      repo.manager.query = jest.fn(async () => []);
      await svc.update(5, { status: NodeStatus.DONE }, 9);
      const [, params] = sqlCalls(repo.manager.query, 'INSERT INTO task_completions')[0];
      expect(params[0]).toBe(5);
      expect(params[2]).toBe(9);
      expect(params[3]).toEqual(new Date('2030-01-10T09:00:00Z'));
    });

    describe('the same cycle completed twice', () => {
      const next = new Date('2030-01-17T09:00:00Z');
      const due = new Date('2030-01-10T09:00:00Z');
      /** The history holds the first completion, for the date in `due`. */
      const withHistory = (repo: RepoMock) =>
        (repo.manager.query = jest.fn(async (sql: string) =>
          sql.includes('FROM task_completions') ? [{ id: 1 }] : [],
        ));

      it('at the same moment: the second finds the task moved on once it has the lock', async () => {
        const { svc, repo, events } = build([repeating()]);
        withHistory(repo);
        // Read first with the old date, then under the lock with the next one.
        repo.findOne.mockImplementation(async (o: { lock?: object }) => repeating(o.lock ? { dueDate: next } : {}));
        await svc.update(5, { status: NodeStatus.DONE });
        expect(repo.findOne).toHaveBeenCalledWith(expect.objectContaining({ lock: { mode: 'pessimistic_write' } }));
        expect(repo.update).not.toHaveBeenCalled();
        expect(events.emit).not.toHaveBeenCalled();
      });

      it('sent again later: `cycleDue` says which cycle was meant; other fields of the change are still saved', async () => {
        const { svc, repo } = build([repeating({ dueDate: next })]);
        withHistory(repo);
        await svc.update(5, { status: NodeStatus.DONE }, 9, due);
        expect(repo.update).not.toHaveBeenCalled();
        await svc.update(5, { status: NodeStatus.DONE, priority: 2 }, 9, due);
        expect(repo.update.mock.calls).toEqual([[5, { priority: 2 }]]);
      });

      it('a cycle whose date was only moved since is completed', async () => {
        const { svc, repo } = build([repeating({ dueDate: next })]);
        await svc.update(5, { status: NodeStatus.DONE }, 9, due);
        expect(repo.update).toHaveBeenCalledWith(5, expect.objectContaining({ status: NodeStatus.OPEN }));
      });

      it('in bulk', async () => {
        const { svc, repo, events } = build([repeating()]);
        withHistory(repo);
        repo.find.mockImplementation(async (o: { lock?: object }) => [repeating(o.lock ? { dueDate: next } : {})]);
        await svc.updateMany([5], { status: NodeStatus.DONE });
        const written = repo.update.mock.calls.filter(([, change]) => 'status' in change || 'dueDate' in change);
        expect(written).toEqual([]);
        expect(events.emit).not.toHaveBeenCalled();
      });
    });

    it('announces what really happened, one by one and in bulk, with what undoing it takes', async () => {
      const query = async (sql: string) =>
        sql.includes('INSERT INTO task_completions')
          ? { insertId: 44 }
          : sql.includes('WITH RECURSIVE tree')
            ? [{ id: 8 }]
            : [];
      for (const bulk of [false, true]) {
        const { svc, repo, events } = build([repeating({ repeatCount: 3, repeatZone: 'UTC' })]);
        repo.manager.query = jest.fn(query);
        if (bulk) await svc.updateMany([5], { status: NodeStatus.DONE });
        else await svc.update(5, { status: NodeStatus.DONE });
        const e = events.emit.mock.calls[0][0];
        expect(Object.keys(e.changes)).toEqual(expect.arrayContaining(['dueDate', 'repeatCount']));
        expect(e.changes).not.toHaveProperty('status');
        expect(e.changes).not.toHaveProperty('repeatAnchor');
        expect(e.undo).toEqual({ cycle: { completionId: 44, repeatZone: 'UTC', subtasks: [8], items: [] } });
      }
    });

    it('a new cycle reopens done subtasks', async () => {
      const { svc, repo } = build([repeating()]);
      repo.manager.query = jest.fn(async (sql: string) =>
        sql.includes('WITH RECURSIVE tree') ? [{ id: 8 }, { id: 9 }] : [],
      );
      await svc.update(5, { status: NodeStatus.DONE });
      const [sql, params] = sqlCalls(repo.manager.query, 'UPDATE nodes SET status')[0];
      expect(sql).toContain("status = 'open'");
      expect(params).toEqual([8, 9]);
    });

    it('a task that opts out keeps its done subtasks done', async () => {
      const { svc, repo } = build([repeating({ repeatResetSubtasks: false })]);
      repo.manager.query = jest.fn(async (sql: string) =>
        sql.includes('WITH RECURSIVE tree') ? [{ id: 8 }, { id: 9 }] : [],
      );
      await svc.update(5, { status: NodeStatus.DONE });
      expect(repo.update).toHaveBeenCalledWith(5, expect.objectContaining({ status: NodeStatus.OPEN }));
      expect(sqlCalls(repo.manager.query, 'WITH RECURSIVE tree')).toHaveLength(0);
      expect(sqlCalls(repo.manager.query, 'UPDATE nodes SET status')).toHaveLength(0);
    });

    it('the opt-out saved together with the completion applies to that cycle', async () => {
      const { svc, repo } = build([repeating()]);
      repo.manager.query = jest.fn(async () => []);
      await svc.update(5, { status: NodeStatus.DONE, repeatResetSubtasks: false });
      expect(sqlCalls(repo.manager.query, 'WITH RECURSIVE tree')).toHaveLength(0);
    });

    it('the last occurrence of a limited series is just done, and is still recorded', async () => {
      const { svc, repo } = build([repeating({ repeatCount: 1 })]);
      repo.manager.query = jest.fn(async () => []);
      await svc.update(5, { status: NodeStatus.DONE });
      expect(repo.update).toHaveBeenCalledWith(5, { status: NodeStatus.DONE });
      expect(sqlCalls(repo.manager.query, 'INSERT INTO task_completions')).toHaveLength(1);
      expect(sqlCalls(repo.manager.query, 'UPDATE task_reminders')).toHaveLength(0);
    });

    it('counts occurrences down', async () => {
      const { svc, repo } = build([repeating({ repeatCount: 3 })]);
      repo.manager.query = jest.fn(async () => []);
      await svc.update(5, { status: NodeStatus.DONE });
      expect(repo.update).toHaveBeenCalledWith(5, expect.objectContaining({ status: NodeStatus.OPEN, repeatCount: 2 }));
    });

    it('bulk completion: repeating tasks start a new cycle, the others become done', async () => {
      const a = repeating({ id: 5 });
      const b = repeating({ id: 6, repeatAfter: undefined });
      const { svc, repo } = build([a, b]);
      const query = jest.fn(async () => []);
      repo.manager.transaction = jest.fn(async (_level: string, fn: (m: object) => unknown) =>
        fn({ query, getRepository: () => repo, createQueryBuilder: chain }),
      );
      await svc.updateMany([5, 6], { status: NodeStatus.DONE });
      expect(repo.update).toHaveBeenCalledWith([6], { status: NodeStatus.DONE });
      expect(repo.update).toHaveBeenCalledWith(
        5,
        expect.objectContaining({ status: NodeStatus.OPEN, dueDate: new Date('2030-01-17T09:00:00Z') }),
      );
      expect(sqlCalls(query, 'daysBefore IS NULL')).toHaveLength(1);
      expect(sqlCalls(query, 'INSERT INTO task_completions')).toHaveLength(1); // only the repeating one
    });

    it('bulk completion reopens subtasks only below the tasks that do not opt out', async () => {
      const a = repeating({ id: 5 });
      const b = repeating({ id: 6, repeatResetSubtasks: false });
      const { svc, repo } = build([a, b]);
      const query = jest.fn(async (_sql: string, _params?: unknown[]) => []);
      repo.manager.transaction = jest.fn(async (_level: string, fn: (m: object) => unknown) =>
        fn({ query, getRepository: () => repo, createQueryBuilder: chain }),
      );
      await svc.updateMany([5, 6], { status: NodeStatus.DONE });
      const lookups = sqlCalls(query, 'WITH RECURSIVE tree');
      expect(lookups).toHaveLength(1);
      expect(lookups[0][1]).toContain(5);
      expect(lookups[0][1]).not.toContain(6);
    });
  });

  it('update: names the actor and the fields that changed', async () => {
    const { svc, events } = build([task({ title: 'Old', priority: 1 })]);
    await svc.update(5, { title: 'New', priority: 1 }, 8);
    expect(events.emit.mock.calls[0][0]).toMatchObject({
      actorId: 8,
      changes: { title: { from: 'Old', to: 'New' } },
    });
    expect(Object.keys(events.emit.mock.calls[0][0].changes)).toEqual(['title']);
  });

  it('update: a change of position only is announced with no changes (the log skips it)', async () => {
    const { svc, events } = build([task({ position: 1 })]);
    await svc.update(5, { position: 2 }, 8);
    expect(events.emit.mock.calls[0][0].changes).toEqual({});
  });

  it('move: records the old and new parent and the actor', async () => {
    const { svc, events } = build([task({ parentId: 10 })]);
    await svc.move(5, 11, 8);
    expect(events.emit.mock.calls[0][0]).toMatchObject({
      actorId: 8,
      changes: { parentId: { from: 10, to: 11 } },
    });
  });

  it('archive and unarchive record the actor and the flag', async () => {
    const { svc, events } = build([project()]);
    await svc.archive(10, 8);
    await svc.unarchive(10, 8);
    expect(events.emit.mock.calls[0][0]).toMatchObject({
      actorId: 8,
      changes: { isArchived: { from: false, to: true } },
    });
    expect(events.emit.mock.calls[1][0]).toMatchObject({
      actorId: 8,
      changes: { isArchived: { from: true, to: false } },
    });
  });

  it("remove: somebody else's project inside moves out and is announced first, only the rest is counted", async () => {
    const theirs = project({ id: 20, name: 'Theirs', ownerId: 8, parentId: 10 });
    const { svc, events, repo } = build([project(), theirs]);
    repo.find.mockResolvedValue([theirs]);
    const below = [
      { id: 20, type: 'project', ownerId: 8, deletedAt: null },
      { id: 21, type: 'project', ownerId: 3, deletedAt: null },
      { id: 22, type: 'task', ownerId: null, deletedAt: new Date() }, // deleted before: goes along, not counted
    ];
    const query = jest.fn(async (sql: string, params: unknown[] = []) =>
      sql.includes('parentId IN') && params.includes(10) ? below : [],
    );
    Object.assign(repo.manager, { query });
    await svc.remove(10, 3);

    const ran = (start: string) =>
      query.mock.calls.filter(([sql]) => sql.startsWith(start)).map(([, params]) => params);
    expect(ran('UPDATE nodes SET parentId = NULL')).toEqual([[20]]);
    expect(ran('UPDATE nodes SET deletedAt')).toEqual([[expect.any(Date), 3, 10, 21, 22]]);
    expect(events.emit.mock.calls.map(([e]) => [e.name, e.nodeId])).toEqual([
      ['project.updated', 20],
      ['project.deleted', 10],
    ]);
    expect(events.emit.mock.calls[0][0]).toMatchObject({ actorId: 3, changes: { parentId: { from: 10, to: null } } });
    expect(events.emit.mock.calls[1][0].changes.descendants).toEqual({ from: 1, to: 0 });
  });

  it('remove: records the actor and how many descendants went with it', async () => {
    const { svc, events } = build([task(), project()]);
    await svc.remove(5, 8);
    const e = events.emit.mock.calls[0][0];
    expect(e).toMatchObject({ name: 'task.deleted', actorId: 8, projectId: 10 });
    expect(e.changes.descendants).toEqual({ from: 0, to: 0 });
  });
});
