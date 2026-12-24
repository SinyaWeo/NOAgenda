import { asMock } from '../../../common/__tests__/test-utils';
import type { DomainEvent, DomainEvents } from '../../../common/domain-events';
import type { NodeRevision } from '../node-revision.entity';
import { MAX_REVISIONS, NodeRevisionService } from '../node-revision.service';

function build(existing = 1) {
  const saved: Partial<NodeRevision>[] = [];
  const repo = {
    create: jest.fn((x: Partial<NodeRevision>) => x),
    save: jest.fn(async (x: Partial<NodeRevision>) => {
      saved.push(x);
      return x;
    }),
    delete: jest.fn(async () => ({ affected: 1 })),
    existsBy: jest.fn(async () => existing > 0),
    find: jest.fn(async () => Array.from({ length: existing }, (_, i) => ({ id: 100 - i }))),
    manager: { query: jest.fn(async () => [{ username: 'alice' }]) },
  };
  const svc = new NodeRevisionService(asMock(repo), asMock<DomainEvents>({ on: jest.fn() }));
  return { svc, repo, saved };
}

const ev = (over: Partial<DomainEvent> = {}): DomainEvent => ({
  name: 'task.updated',
  data: { id: 5, title: 'T', description: 'x'.repeat(500) },
  nodeId: 5,
  actorId: 2,
  changes: { description: { from: 'a', to: 'b' } },
  ...over,
});

describe('NodeRevisionService.handle', () => {
  it('keeps the full text when the description changes', async () => {
    const { svc, saved } = build();
    await svc.handle(ev());
    expect(saved[0]).toMatchObject({ nodeId: 5, actorId: 2, actorName: 'alice', title: 'T' });
    expect(saved[0].description).toHaveLength(500);
  });

  it('keeps what this write left, not what someone else saved just after it', async () => {
    const { svc, saved } = build();
    const texts = { before: { title: 'T', description: 'a' }, after: { title: 'T', description: 'mine' } };
    await svc.handle(ev({ texts, data: { id: 5, title: 'T', description: 'theirs' } }));
    expect(saved.map((r) => r.description)).toEqual(['mine']);
  });

  it('keeps the original of a task from a template or an import before its first change', async () => {
    const { svc, saved } = build(0);
    const createdAt = new Date('2026-12-01T10:00:00Z');
    const texts = { before: { title: 'T', description: 'original' }, after: { title: 'T', description: 'new' } };
    await svc.handle(ev({ texts, data: { id: 5, title: 'T', description: 'new', createdBy: 7, createdAt } }));
    expect(saved).toEqual([
      expect.objectContaining({ description: 'original', actorId: 7, createdAt }),
      expect.objectContaining({ description: 'new', actorId: 2 }),
    ]);
  });

  it('records creation', async () => {
    const { svc, saved } = build();
    await svc.handle(ev({ name: 'project.created', changes: undefined }));
    expect(saved).toHaveLength(1);
  });

  it('ignores updates that touch neither title nor description', async () => {
    const { svc, saved } = build();
    await svc.handle(ev({ changes: { status: { from: 'a', to: 'b' } } }));
    await svc.handle(ev({ changes: {} }));
    await svc.handle(ev({ name: 'comment.created' }));
    expect(saved).toHaveLength(0);
  });

  it('keeps revisions when a node is deleted (it may be restored)', async () => {
    const { svc, repo, saved } = build();
    await svc.handle(ev({ name: 'task.deleted' }));
    expect(repo.delete).not.toHaveBeenCalled();
    expect(saved).toHaveLength(0);
  });

  it('trims beyond the cap', async () => {
    const { svc, repo } = build(MAX_REVISIONS);
    await svc.handle(ev());
    expect(repo.delete).toHaveBeenCalledTimes(1);
  });
});

describe('NodeRevisionService.descriptionBy', () => {
  const rev = (id: number, actorId: number | null, description: string | null) => ({
    id,
    actorId,
    actorName: actorId ? `user${actorId}` : null,
    description,
  });

  it('names who wrote the current text, not who renamed it later', async () => {
    const { svc, repo } = build();
    repo.find.mockResolvedValueOnce([rev(4, 1, 'b'), rev(3, 2, 'b'), rev(2, 1, 'a'), rev(1, 1, null)] as never);
    await expect(svc.descriptionBy({ id: 5, description: 'b', createdBy: 1 })).resolves.toEqual({
      id: 2,
      username: 'user2',
    });
  });

  it('falls back to the creator when there is no revision, and to nothing without text', async () => {
    const { svc, repo } = build();
    repo.find.mockResolvedValueOnce([] as never);
    await expect(svc.descriptionBy({ id: 5, description: 'b', createdBy: 7 })).resolves.toEqual({
      id: 7,
      username: 'alice',
    });
    await expect(svc.descriptionBy({ id: 5, description: '', createdBy: 7 })).resolves.toBeNull();
  });
});
