import { createHmac } from 'crypto';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { BLOCKED_ADDRESS } from '../../../common/url-guard';
import { WebhookDispatcher, type Delivery } from '../webhook-dispatcher.service';
import type { NodeAccessService } from '../../node/node-access.service';
import { Access } from '../../node/node-access.service';
import { FindOperator, type Repository } from 'typeorm';
import type { Webhook } from '../webhook.entity';
import type { Node } from '../../node/node.entity';
import type { UserService } from '../../user/user.service';
import type { NotificationService } from '../../notification/notification.service';
import type { DomainEvents } from '../../../common/domain-events';
import { asMock, onDemo, type Mocks } from '../../../common/__tests__/test-utils';

const hook = (over: Record<string, unknown> = {}) => ({
  id: 1,
  url: 'https://hooks.example.com/in',
  event: '*',
  active: true,
  secret: null,
  projectId: null,
  userId: null,
  failureCount: 0,
  lastStatus: 200,
  ...over,
});

type NodeRow = { id: number; type: string; parentId: number | null; ownerId?: number };

const sending = (event: string, data: unknown = {}): Delivery => ({
  id: 'd-1',
  event,
  occurredAt: new Date('2026-01-01T10:00:00Z'),
  data: Buffer.from(JSON.stringify(data)),
});

/** The rows a `findBy` would find. */
const matching = (rows: Record<string, unknown>[], where: Record<string, unknown>) =>
  rows.filter((row) =>
    Object.entries(where).every(([field, want]) => {
      if (!(want instanceof FindOperator)) return row[field] === want;
      return want.type === 'isNull' ? row[field] == null : (want.value as unknown[]).includes(row[field]);
    }),
  );

function build(
  hooks: { id: number }[],
  opts: { levels?: Record<number, Access>; nodes?: NodeRow[]; locked?: number[] } = {},
) {
  const qb: Mocks = { execute: jest.fn(async () => ({ affected: 0 })) };
  for (const k of ['update', 'set', 'where', 'andWhere']) qb[k] = jest.fn(() => qb);
  const repo: Mocks = {
    existsBy: jest.fn(async () => hooks.length > 0),
    findBy: jest.fn(async (where: Record<string, unknown>) => matching(hooks as Record<string, unknown>[], where)),
    update: jest.fn(async () => ({})),
    findOneBy: jest.fn(async ({ id }: { id: number }) => hooks.find((h) => h.id === id) ?? null),
    createQueryBuilder: jest.fn(() => qb),
  };
  const nodes: Mocks = {
    findOne: jest.fn(
      async ({ where }: { where: { id: number } }) => (opts.nodes ?? []).find((n) => n.id === where.id) ?? null,
    ),
  };
  const access: Mocks = {
    level: jest.fn(async (u: number) => opts.levels?.[u] ?? Access.NONE),
    projectReaders: jest.fn(
      async () =>
        new Set(
          Object.entries(opts.levels ?? {})
            .filter(([, level]) => level >= Access.READ)
            .map(([u]) => Number(u)),
        ),
    ),
  };
  const bus: Mocks = { on: jest.fn() };
  const users: Mocks = {
    reachable: jest.fn(async (ids: number[]) => new Set(ids.filter((id) => !opts.locked?.includes(id)))),
  };
  const notifications: Mocks = { notify: jest.fn(async () => true) };
  return {
    svc: new WebhookDispatcher(
      asMock<Repository<Webhook>>(repo),
      asMock<Repository<Node>>(nodes),
      asMock<NodeAccessService>(access),
      asMock<DomainEvents>(bus),
      asMock<UserService>(users),
      asMock<NotificationService>(notifications),
    ),
    repo,
    qb,
    users,
    notifications,
    access,
    bus,
  };
}

describe('WebhookDispatcher.recipientsOf', () => {
  const event = { name: 'task.updated', data: {}, nodeId: 5, projectId: 10, owner: 3 };

  it('gives a project webhook only the events of its own project', async () => {
    const { svc } = build([hook({ id: 1, projectId: 10 }), hook({ id: 2, projectId: 11 })]);
    expect((await svc.recipientsOf(event)).map((h) => h.id)).toEqual([1]);
  });

  it('gives a user webhook the events of projects the user can read', async () => {
    const { svc } = build([hook({ id: 1, userId: 7 }), hook({ id: 2, userId: 8 })], { levels: { 7: Access.READ } });
    expect((await svc.recipientsOf(event)).map((h) => h.id)).toEqual([1]);
  });

  it('never leaks a project event to a user without access', async () => {
    const { svc } = build([hook({ userId: 8 })], { levels: { 8: Access.NONE } });
    expect(await svc.recipientsOf(event)).toEqual([]);
  });

  it('gives the owner their personal task events, and nobody else', async () => {
    const { svc } = build([hook({ id: 1, userId: 3 }), hook({ id: 2, userId: 4 })], {
      levels: { 3: Access.ADMIN, 4: Access.WRITE },
    });
    const personal = { name: 'task.created', data: {}, nodeId: 5, projectId: null, owner: 3 };
    expect((await svc.recipientsOf(personal)).map((h) => h.id)).toEqual([1]);
  });

  it("stops at a subtask its creator can no longer read (unassigned from someone else's task)", async () => {
    const { svc } = build([hook({ userId: 3 })], { levels: { 3: Access.NONE } });
    const personal = { name: 'comment.created', data: {}, nodeId: 5, projectId: null, owner: 3 };
    expect(await svc.recipientsOf(personal)).toEqual([]);
  });

  it('a project webhook stops when whoever set it up no longer manages the project', async () => {
    const hooks = [
      hook({ id: 1, projectId: 10, createdBy: 7 }),
      hook({ id: 2, projectId: 10, createdBy: 8 }),
      hook({ id: 3, projectId: 10, createdBy: null }), // added before authors were recorded
    ];
    const { svc } = build(hooks, { levels: { 7: Access.ADMIN, 8: Access.WRITE } });
    expect((await svc.recipientsOf(event)).map((h) => h.id)).toEqual([1, 3]);
  });

  it('keeps delivering a deleted project to its owner although it no longer exists', async () => {
    const { svc } = build([hook({ userId: 3 })]);
    const gone = { name: 'project.deleted', data: {}, nodeId: 10, projectId: 10, owner: 3 };
    expect(await svc.recipientsOf(gone)).toHaveLength(1);
  });

  it('looks the project up when the event did not say (comments)', async () => {
    const { svc } = build([hook({ projectId: 10 })], {
      nodes: [
        { id: 5, type: 'task', parentId: 9 },
        { id: 9, type: 'task', parentId: 10 },
        { id: 10, type: 'project', parentId: null },
      ],
    });
    expect(await svc.recipientsOf({ name: 'comment.created', data: {}, nodeId: 5 })).toHaveLength(1);
  });

  it('finds the project of a node that is already in the trash', async () => {
    const { svc } = build([hook({ projectId: 10 })], {
      nodes: [
        { id: 5, type: 'task', parentId: 10 },
        { id: 10, type: 'project', parentId: null },
      ],
    });
    const nodes = (svc as unknown as { nodes: Mocks }).nodes;
    expect(await svc.recipientsOf({ name: 'task.deleted', data: {}, nodeId: 5 })).toHaveLength(1);
    for (const [arg] of nodes.findOne.mock.calls) expect(arg).toMatchObject({ withDeleted: true });
  });

  it('takes only active webhooks for this event or "*"', async () => {
    const hooks = [
      hook({ id: 1, projectId: 10 }),
      hook({ id: 2, projectId: 10, event: 'task.updated' }),
      hook({ id: 3, projectId: 10, event: 'task.created' }),
      hook({ id: 4, projectId: 10, active: false }),
      hook({ id: 5, userId: 7, event: 'task.created' }),
    ];
    const { svc } = build(hooks, { levels: { 7: Access.READ } });
    expect((await svc.recipientsOf(event)).map((h) => h.id)).toEqual([1, 2]);
  });

  it('checks nobody whose webhook has nothing to do with it, and asks nothing more without webhooks', async () => {
    const strangers = Array.from({ length: 300 }, (_, i) => hook({ id: i + 10, userId: i + 1000 }));
    const { svc, users, access, repo } = build([hook({ id: 1, userId: 7 }), ...strangers], {
      levels: { 7: Access.READ },
    });
    expect((await svc.recipientsOf(event)).map((h) => h.id)).toEqual([1]);
    expect(users.reachable).toHaveBeenCalledWith([7]);
    expect(access.level).not.toHaveBeenCalled();
    expect(repo.findBy).toHaveBeenCalledTimes(2);

    const none = build([]);
    await none.svc.recipientsOf(event);
    expect(none.access.projectReaders).not.toHaveBeenCalled();
  });
});

describe('WebhookDispatcher and locked accounts', () => {
  const event = { name: 'task.updated', data: {}, nodeId: 5, projectId: 10 };

  it("leaves out a locked person's own webhooks and those they set up in projects", async () => {
    const hooks = [
      hook({ id: 1, userId: 7 }),
      hook({ id: 2, projectId: 10, createdBy: 7 }),
      hook({ id: 3, projectId: 10, createdBy: 8 }),
      hook({ id: 4, projectId: 10 }), // author not known
    ];
    const { svc } = build(hooks, { levels: { 7: Access.ADMIN, 8: Access.ADMIN }, locked: [7] });
    expect((await svc.recipientsOf(event)).map((h) => h.id)).toEqual([3, 4]);
  });

  it('sends nothing more when the account is locked while a delivery waits', async () => {
    const { svc, users } = build([hook({ userId: 7 })], { levels: { 7: Access.READ } });
    const deliverOnce = jest.fn();
    svc.deliverOnce = asMock<WebhookDispatcher['deliverOnce']>(deliverOnce);
    users.reachable.mockResolvedValueOnce(new Set([7])).mockResolvedValue(new Set());
    await svc.dispatch(event);
    await new Promise((r) => setImmediate(r));
    expect(users.reachable).toHaveBeenCalledTimes(2);
    expect(deliverOnce).not.toHaveBeenCalled();
  });

  it('tells a member that a project was deleted: their access is read with the trash', async () => {
    const { svc, access } = build([hook({ userId: 7 })], { levels: { 7: Access.READ } });
    expect(
      await svc.recipientsOf({ name: 'project.deleted', data: {}, nodeId: 10, projectId: 10, owner: 3 }),
    ).toHaveLength(1);
    expect(access.projectReaders).toHaveBeenCalledWith(10);
  });
});

describe('WebhookDispatcher with too much waiting', () => {
  it('takes a change of 500 tasks for several webhooks, and shows when even more was dropped', async () => {
    const { svc, repo } = build([hook({ userId: 7 })], { levels: { 7: Access.READ } });
    svc.deliverOnce = jest.fn(() => new Promise<never>(() => undefined));
    const event = { name: 'task.updated', data: {}, nodeId: 5, projectId: 10 };
    for (let i = 0; i < 2000; i++) await svc.dispatch(event);
    expect(repo.update).not.toHaveBeenCalled();
    for (let i = 0; i < 150; i++) await svc.dispatch(event);
    expect(repo.update).toHaveBeenCalledTimes(1); // noted once a minute, not per delivery
    expect(repo.update).toHaveBeenCalledWith(1, { droppedAt: expect.any(Date) });
  });

  it('keeps at most 24 MB of texts for one person (500 long tasks), each text once', async () => {
    const { svc, repo } = build([hook({ id: 1, userId: 7 }), hook({ id: 2, userId: 7 })], {
      levels: { 7: Access.READ },
    });
    svc.deliverOnce = jest.fn(() => new Promise<never>(() => undefined));
    const { queue } = svc as unknown as { queue: { bytes: number } };
    const event = { name: 'task.updated', data: { description: 'ř'.repeat(20_000) }, nodeId: 5, projectId: 10 };
    for (let i = 0; i < 500; i++) await svc.dispatch(event);
    expect(repo.update).not.toHaveBeenCalled();
    for (let i = 0; i < 150; i++) await svc.dispatch(event);
    expect(repo.update).toHaveBeenCalledWith(1, { droppedAt: expect.any(Date) });
    expect(queue.bytes).toBeGreaterThan(24e6);
    expect(queue.bytes).toBeLessThan(25.2e6);
  });
});

describe('WebhookDispatcher.deliverOnce', () => {
  afterEach(() => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE;
  });
  const mockSend = (svc: WebhookDispatcher, status: number) => {
    const send = jest.fn(async () => status);
    svc.send = asMock<WebhookDispatcher['send']>(send);
    return send;
  };

  it('POSTs JSON with an HMAC signature when there is a secret', async () => {
    const { svc } = build([]);
    const send = mockSend(svc, 200);
    const r = await svc.deliverOnce(
      { url: 'https://1.1.1.1/hook', secret: 's3cret' },
      sending('task.created', { id: 1 }),
    );
    expect(r).toMatchObject({ ok: true, status: 200 });
    const [url, headers, body] = send.mock.calls[0] as unknown as [string, Record<string, string>, string];
    expect(url).toBe('https://1.1.1.1/hook');
    expect(headers['X-NOAgenda-Event']).toBe('task.created');
    expect(headers['X-NOAgenda-Signature']).toBe('sha256=' + createHmac('sha256', 's3cret').update(body).digest('hex'));
    expect(headers['X-NOAgenda-Delivery']).toBe('d-1');
    expect(JSON.parse(body)).toEqual({
      event: 'task.created',
      occurredAt: '2026-01-01T10:00:00.000Z',
      deliveredAt: expect.any(String),
      data: { id: 1 },
    });
  });

  it('sends no signature without a secret', async () => {
    const { svc } = build([]);
    const send = mockSend(svc, 204);
    await svc.deliverOnce({ url: 'https://1.1.1.1/hook', secret: undefined }, sending('x'));
    expect(
      (send.mock.calls[0] as unknown as [string, Record<string, string>])[1]['X-NOAgenda-Signature'],
    ).toBeUndefined();
  });

  it.each([
    [500, true],
    [429, true],
    [404, false],
    [302, false],
  ])('status %i: failure, retry=%p', async (status, retry) => {
    const { svc } = build([]);
    mockSend(svc, status);
    const r = await svc.deliverOnce({ url: 'https://1.1.1.1/hook' }, sending('x'));
    expect(r).toMatchObject({ ok: false, status, retry });
  });

  it('retries network errors', async () => {
    const { svc } = build([]);
    svc.send = jest.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(await svc.deliverOnce({ url: 'https://1.1.1.1/hook' }, sending('x'))).toMatchObject({
      ok: false,
      status: null,
      retry: true,
      error: 'ECONNREFUSED',
    });
  });

  it('does not retry when the connect-time lookup found an internal address (DNS rebinding)', async () => {
    const { svc } = build([]);
    svc.send = jest.fn(async () => {
      throw Object.assign(new Error('url must point to a public address'), { code: BLOCKED_ADDRESS });
    });
    expect(await svc.deliverOnce({ url: 'https://1.1.1.1/hook' }, sending('x'))).toMatchObject({
      ok: false,
      retry: false,
    });
  });

  it('refuses internal addresses without connecting (and does not retry)', async () => {
    const { svc } = build([]);
    const send = mockSend(svc, 200);
    const r = await svc.deliverOnce({ url: 'http://169.254.169.254/latest' }, sending('x'));
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('WebhookDispatcher.send', () => {
  afterEach(() => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE;
  });
  const post = (url: string) => build([]).svc.send(url, { 'Content-Type': 'application/json' }, '{}');

  it('refuses internal IP literals', async () => {
    await expect(post('http://127.0.0.1:9/hook')).rejects.toMatchObject({ code: BLOCKED_ADDRESS });
  });

  it('refuses a name that resolves to an internal address, using the answer it would connect to', async () => {
    // localhost is resolved by the connect-time lookup, which is what stops DNS rebinding.
    await expect(post('http://localhost:9/hook')).rejects.toMatchObject({ code: BLOCKED_ADDRESS });
  });

  it('delivers to a local server and does not follow redirects when allowed', async () => {
    process.env.WEBHOOK_ALLOW_PRIVATE = 'true';
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(req.url ?? '');
      res.statusCode = req.url === '/redir' ? 302 : 204;
      res.setHeader('Location', '/ok');
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    try {
      await expect(post(`http://127.0.0.1:${port}/ok`)).resolves.toBe(204);
      await expect(post(`http://127.0.0.1:${port}/redir`)).resolves.toBe(302);
      expect(seen).toEqual(['/ok', '/redir']);
    } finally {
      server.close();
    }
  });
});

describe('WebhookDispatcher.record', () => {
  it('stores success and resets the failure streak', async () => {
    const { svc, repo } = build([]);
    await svc.record(1, { ok: true, status: 200, error: null });
    expect(repo.update).toHaveBeenCalledWith(1, expect.objectContaining({ lastStatus: 200, failureCount: 0 }));
  });

  const failed = { ok: false, status: 500, error: 'HTTP 500' };

  it('counts a failure and keeps the webhook on while the database finds it did not fail long enough', async () => {
    const { svc, repo, qb, notifications } = build([hook()]);
    await svc.record(1, failed);
    expect(repo.update).toHaveBeenCalledWith(1, expect.objectContaining({ lastStatus: 500, lastError: 'HTTP 500' }));
    // Both: enough failures, and over a day.
    expect(qb.where).toHaveBeenCalledWith(expect.stringContaining('failureCount >= :failures'), {
      id: 1,
      failures: 20,
    });
    expect(qb.andWhere).toHaveBeenCalledWith('failingSince <= NOW() - INTERVAL 24 HOUR');
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it.each([
    ["a user's own", { userId: 7 }, 7, null],
    ["a project's, to who set it up", { projectId: 10, createdBy: 8 }, 8, 10],
    ["an older project's, to the project's owner", { projectId: 10 }, 3, 10],
  ])('tells about one switched off: %s', async (_name, over, person, nodeId) => {
    const project = { id: 10, type: 'project', parentId: null, ownerId: 3 };
    const { svc, qb, notifications } = build([hook({ url: 'https://hooks.example.com/T0/secret', ...over })], {
      nodes: [project],
    });
    qb.execute.mockResolvedValue({ affected: 1 });
    await svc.record(1, failed);
    expect(notifications.notify).toHaveBeenCalledWith({
      type: 'webhook_disabled',
      recipients: [person],
      actorId: null,
      nodeId,
      kind: 'webhook',
      title: 'hooks.example.com', // not the path: it is a credential
    });
  });
});

describe('WebhookDispatcher retries', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  it('retries after a delay without holding a worker slot, and records only the final outcome', async () => {
    const { svc, repo } = build([hook({ projectId: 10 })]);
    const results = [
      { ok: false, status: 500, error: 'HTTP 500', retry: true },
      { ok: false, status: 503, error: 'HTTP 503', retry: true },
      { ok: true, status: 200, error: null, retry: false },
    ];
    const deliverOnce = jest.fn(async () => results.shift()!);
    svc.deliverOnce = asMock<WebhookDispatcher['deliverOnce']>(deliverOnce);
    const { queue } = svc as unknown as { queue: { size: number } };

    await svc.dispatch({ name: 'task.updated', data: {}, nodeId: 5, projectId: 10 });
    await flush();
    expect(deliverOnce).toHaveBeenCalledTimes(1);
    expect(queue.size).toBe(0); // the slot is free while waiting for the retry
    expect(repo.update).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(2000);
    await flush();
    expect(deliverOnce).toHaveBeenCalledTimes(2);
    expect(queue.size).toBe(0);

    await jest.advanceTimersByTimeAsync(10000);
    await flush();
    expect(deliverOnce).toHaveBeenCalledTimes(3);
    const ids = new Set((deliverOnce.mock.calls as unknown as [unknown, Delivery][]).map(([, d]) => d.id));
    expect(ids.size).toBe(1); // one delivery, tried three times
    expect(repo.update).toHaveBeenCalledTimes(1);
    expect(repo.update).toHaveBeenCalledWith(1, expect.objectContaining({ lastStatus: 200, failureCount: 0 }));
  });

  it('sends nothing more once the webhook was switched off while a delivery waited', async () => {
    const { svc, repo } = build([hook({ projectId: 10 })]);
    const deliverOnce = jest.fn(async () => ({ ok: false, status: 500, error: 'HTTP 500', retry: true }));
    svc.deliverOnce = asMock<WebhookDispatcher['deliverOnce']>(deliverOnce);

    await svc.dispatch({ name: 'task.updated', data: {}, nodeId: 5, projectId: 10 });
    await flush();
    expect(deliverOnce).toHaveBeenCalledTimes(1);
    repo.findOneBy.mockResolvedValue(null);
    await jest.advanceTimersByTimeAsync(20000);
    await flush();
    expect(repo.findOneBy).toHaveBeenLastCalledWith({ id: 1, active: true });
    expect(deliverOnce).toHaveBeenCalledTimes(1);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('gives up after three attempts and records the failure', async () => {
    const { svc, repo } = build([hook({ projectId: 10 })]);
    const deliverOnce = jest.fn(async () => ({ ok: false, status: 500, error: 'HTTP 500', retry: true }));
    svc.deliverOnce = asMock<WebhookDispatcher['deliverOnce']>(deliverOnce);

    await svc.dispatch({ name: 'task.updated', data: {}, nodeId: 5, projectId: 10 });
    await jest.advanceTimersByTimeAsync(20000);
    await flush();
    expect(deliverOnce).toHaveBeenCalledTimes(3);
    expect(repo.update).toHaveBeenCalledTimes(1);
    expect(repo.update.mock.calls[0][1]).toMatchObject({ failureCount: expect.any(Function) });
  });

  it('does not retry a non-retryable failure', async () => {
    const { svc, repo } = build([hook({ projectId: 10 })]);
    const deliverOnce = jest.fn(async () => ({ ok: false, status: 404, error: 'HTTP 404', retry: false }));
    svc.deliverOnce = asMock<WebhookDispatcher['deliverOnce']>(deliverOnce);

    await svc.dispatch({ name: 'task.updated', data: {}, nodeId: 5, projectId: 10 });
    await jest.advanceTimersByTimeAsync(20000);
    await flush();
    expect(deliverOnce).toHaveBeenCalledTimes(1);
    expect(repo.update).toHaveBeenCalledTimes(1);
    expect(repo.update.mock.calls[0][1]).toMatchObject({ failureCount: expect.any(Function) });
  });
});

describe('WebhookDispatcher shares the queue fairly', () => {
  it("a user's webhooks that never answer do not hold up anyone else's", async () => {
    const slow = Array.from({ length: 60 }, (_, i) => hook({ id: i + 1, userId: 8 }));
    const others = [
      hook({ id: 101, userId: 7 }),
      hook({ id: 102, projectId: 10, createdBy: 9 }),
      hook({ id: 103, projectId: 10 }),
    ];
    const { svc } = build([...slow, ...others], { levels: { 7: Access.READ, 8: Access.READ, 9: Access.ADMIN } });
    const reached: number[] = [];
    svc.deliverOnce = asMock<WebhookDispatcher['deliverOnce']>(
      jest.fn((h: { id: number }) => {
        reached.push(h.id);
        return new Promise(() => undefined);
      }),
    );
    await svc.dispatch({ name: 'task.updated', data: {}, nodeId: 5, projectId: 10 });
    await new Promise((r) => setImmediate(r));
    expect(reached.filter((id) => id <= 60)).toHaveLength(3);
    expect(reached).toEqual(expect.arrayContaining([101, 102, 103]));
  });
});

describe('WebhookDispatcher and webhooks that do not answer', () => {
  it('leaves free slots for the others when those of many people never had a successful delivery', async () => {
    const hanging = Array.from({ length: 20 }, (_, i) => hook({ id: i + 1, userId: i + 100, lastStatus: null }));
    const levels = Object.fromEntries([...hanging.map((h) => [h.userId, Access.READ]), [7, Access.READ]]);
    const { svc } = build([...hanging, hook({ id: 101, userId: 7 })], { levels });
    const reached: number[] = [];
    svc.deliverOnce = asMock<WebhookDispatcher['deliverOnce']>(
      jest.fn((h: { id: number }) => {
        reached.push(h.id);
        return new Promise(() => undefined);
      }),
    );
    for (let i = 0; i < 3; i++) await svc.dispatch({ name: 'task.updated', data: {}, nodeId: 5, projectId: 10 });
    await new Promise((r) => setImmediate(r));
    expect(reached.filter((id) => id === 101)).toHaveLength(3);
    expect(reached.filter((id) => id < 101)).toHaveLength(4);
  });
});

describe('WebhookDispatcher on the demo', () => {
  it('sends nothing, not even for a webhook that is already there', async () => {
    const { svc, repo } = build([hook({ userId: 3 })], { levels: { 3: Access.ADMIN } });
    await onDemo(() => svc.dispatch({ name: 'task.updated', data: {}, nodeId: 5, projectId: 10, owner: 3 }));
    expect(repo.existsBy).not.toHaveBeenCalled();
  });
});
