import { asMock } from '../../../common/__tests__/test-utils';
import type { DomainEvent, DomainEvents } from '../../../common/domain-events';
import type { NodeService } from '../../node/node.service';
import type { Activity } from '../activity.entity';
import { ActivityService, retentionDays } from '../activity.service';

function build(opts: { projectOwner?: number } = {}) {
  const saved: Partial<Activity>[] = [];
  const repo = {
    create: jest.fn((x: Partial<Activity>) => x),
    save: jest.fn(async (x: Partial<Activity>) => {
      saved.push(x);
      return x;
    }),
    delete: jest.fn(async () => ({ affected: 4 })),
    manager: { query: jest.fn(async () => [{ username: 'alice' }]) },
  };
  const nodes = {
    projectIdOf: jest.fn(async (n: { id: number; type: string; parentId: number | null }) =>
      n.type === 'project' ? n.id : n.parentId,
    ),
    projectIdsOf: jest.fn(async (ids: number[]) => new Map(ids.map((id) => [id, 10]))),
    projectOwner: jest.fn(async () => opts.projectOwner ?? 3),
  };
  const svc = new ActivityService(asMock(repo), asMock<DomainEvents>({ on: jest.fn() }), asMock<NodeService>(nodes));
  return { svc, repo, saved, nodes };
}

const taskEvent = (over: Partial<DomainEvent> = {}): DomainEvent => ({
  name: 'task.updated',
  data: { id: 5, type: 'task', title: 'Write docs', parentId: 10 },
  nodeId: 5,
  owner: 7,
  actorId: 2,
  changes: { title: { from: 'a', to: 'b' } },
  ...over,
});

describe('ActivityService.record', () => {
  it('stores who did what to which node, with names snapshotted', async () => {
    const { svc, saved } = build();
    await svc.record(taskEvent());
    expect(saved[0]).toMatchObject({
      nodeId: 5,
      projectId: 10,
      actorId: 2,
      actorName: 'alice',
      ownerId: 3, // the project's owner, not the task creator
      nodeType: 'task',
      nodeTitle: 'Write docs',
      action: 'task.updated',
      changes: { title: { from: 'a', to: 'b' } },
    });
  });

  it('stores the API token an agent used, and none for a change made in the app', async () => {
    const { svc, saved } = build();
    await svc.record(taskEvent({ apiTokenName: 'OpenClaw' }));
    await svc.record(taskEvent());
    expect(saved.map((r) => [r.actorName, r.apiTokenName])).toEqual([
      ['alice', 'OpenClaw'],
      ['alice', null],
    ]);
  });

  it('cleans a token name saved before names were checked', async () => {
    const { svc, saved } = build();
    await svc.record(taskEvent({ apiTokenName: `bob\n\u202E${'x'.repeat(100)}` }));
    expect(saved[0].apiTokenName).toBe(`bob ${'x'.repeat(56)}`);
  });

  it('remembers the project a move took the task out of, and nothing when it stayed', async () => {
    const { svc, saved } = build();
    await svc.record(taskEvent({ fromProjectId: 20 }));
    await svc.record(taskEvent({ fromProjectId: 10 }));
    expect(saved.map((r) => [r.projectId, r.fromProjectId])).toEqual([
      [10, 20],
      [10, null],
    ]);
  });

  it('skips an update that changed nothing', async () => {
    const { svc, repo } = build();
    await expect(svc.record(taskEvent({ changes: {} }))).resolves.toBeNull();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('keeps a deleted project with its owner (the project row is already gone)', async () => {
    const { svc, saved } = build();
    await svc.record({
      name: 'project.deleted',
      data: { id: 10, type: 'project', name: 'Docs', parentId: null },
      nodeId: 10,
      projectId: 10,
      owner: 9,
      actorId: 9,
      changes: { descendants: { from: 3, to: 0 } },
    });
    expect(saved[0]).toMatchObject({ nodeType: 'project', nodeTitle: 'Docs', ownerId: 9, projectId: 10 });
  });

  it('uses the event title and looks the project up for events that carry no node data', async () => {
    const { svc, saved, nodes } = build();
    await svc.record({
      name: 'comment.created',
      data: { id: 1 },
      nodeId: 5,
      owner: 7,
      actorId: 2,
      title: 'Write docs',
    });
    expect(nodes.projectIdsOf).toHaveBeenCalledWith([5]);
    expect(saved[0]).toMatchObject({ nodeTitle: 'Write docs', projectId: 10, nodeType: 'task', changes: null });
  });

  it('a personal task belongs to its creator', async () => {
    const { svc, saved } = build();
    await svc.record(taskEvent({ data: { id: 5, type: 'task', title: 'Mine', parentId: null }, owner: 7 }));
    expect(saved[0]).toMatchObject({ projectId: null, ownerId: 7 });
  });
});

describe('ActivityService.withParents', () => {
  const move = (from: number | null, to: number | null) => ({ changes: { parentId: { from, to } } });

  it('adds the names of the places a move names, those the reader may know', async () => {
    const { svc, repo } = build();
    repo.manager.query.mockResolvedValue([{ id: 63, title: 'Home' }] as never);
    const page = { items: [move(63, 66), move(null, 63), { changes: null }], next: null };
    const out = await svc.withParents(asMock(page), async (id) => id !== 66);
    expect(repo.manager.query).toHaveBeenCalledWith(expect.any(String), [63]);
    expect(out.items.map((e) => e.parents)).toEqual([{ 63: 'Home' }, { 63: 'Home' }, undefined]);
  });

  it('asks for nothing when no entry is a move', async () => {
    const { svc, repo } = build();
    const page = { items: [], next: null };
    await expect(svc.withParents(page, async () => true)).resolves.toBe(page);
    expect(repo.manager.query).not.toHaveBeenCalled();
  });
});

describe('ActivityService retention', () => {
  it('purges what is older than the retention period', async () => {
    const { svc, repo } = build();
    await expect(svc.purgeOld(new Date('2026-11-22T00:00:00Z'))).resolves.toBe(4);
    const where = (repo.delete.mock.calls[0] as unknown as [{ createdAt: { _value: Date } }])[0];
    expect(where.createdAt._value.toISOString()).toBe('2025-11-22T00:00:00.000Z');
  });

  it('retentionDays defaults to a year and accepts a positive number', () => {
    expect(retentionDays(undefined)).toBe(365);
    expect(retentionDays('abc')).toBe(365);
    expect(retentionDays('0')).toBe(365);
    expect(retentionDays('30')).toBe(30);
  });
});
