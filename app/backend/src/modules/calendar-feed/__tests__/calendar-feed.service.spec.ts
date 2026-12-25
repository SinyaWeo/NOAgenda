import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { IsNull, type Repository } from 'typeorm';
import { CalendarFeedService, CALENDAR_TOKEN_PREFIX } from '../calendar-feed.service';
import type { CalendarFeed } from '../calendar-feed.entity';
import type { Node } from '../../node/node.entity';
import { Access, type NodeAccessService } from '../../node/node-access.service';
import type { TaskService } from '../../task/task.service';
import type { MailService } from '../../mail/mail.service';
import { sha256 } from '../../../common/tokens';
import { asMock } from '../../../common/__tests__/test-utils';

const TOKEN = CALENDAR_TOKEN_PREFIX + 'a'.repeat(48);
const NOW = new Date('2026-11-29T10:00:00Z');

function build(opts: { owner?: object | null; tasks?: object[]; level?: Access; subtree?: number[] } = {}) {
  const qb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn(async () => opts.tasks ?? []),
  };
  const owner =
    opts.owner === undefined
      ? { feedId: 4, feedName: 'Work', projectId: null, userId: 3, timezone: 'Europe/Prague', lastUsedAt: null }
      : opts.owner;
  const repo = {
    find: jest.fn(),
    findOneBy: jest.fn(),
    delete: jest.fn(async () => ({})),
    update: jest.fn(async () => ({})),
    create: jest.fn((x: Record<string, unknown>) => x),
    save: jest.fn(async (x: Record<string, unknown>) => ({ id: 9, ...x })),
    manager: { query: jest.fn(async (_sql: string, _params: unknown[]) => (owner ? [owner] : [])) },
  };
  const nodes = {
    createQueryBuilder: jest.fn(() => qb),
    find: jest.fn(async () => [{ id: 12, name: 'Home', isArchived: true }]),
    manager: { query: jest.fn(async () => (opts.subtree ?? []).map((id) => ({ id }))) },
  };
  const access = {
    assertProject: jest.fn(async () => undefined),
    level: jest.fn(async () => opts.level ?? Access.READ),
    levels: jest.fn(async (_u: number, ids: number[]) => new Map(ids.map((id) => [id, id === 12 ? Access.READ : 0]))),
  };
  const tasks = { occurrences: jest.fn(async () => []) };
  const mail = { link: (p: string) => `https://noa.example${p}` };
  const svc = new CalendarFeedService(
    asMock<Repository<CalendarFeed>>(repo),
    asMock<Repository<Node>>(nodes),
    asMock<NodeAccessService>(access),
    asMock<TaskService>(tasks),
    asMock<MailService>(mail),
  );
  return { svc, repo, qb, access, tasks };
}

describe('CalendarFeedService', () => {
  it('create returns the raw token once and stores only its hash', async () => {
    const { svc, repo } = build();
    const res = await svc.create(3, 'Work');
    expect(res.rawToken).toMatch(/^noc_[a-f0-9]{48}$/);
    const stored = repo.create.mock.calls[0][0];
    expect(stored).toMatchObject({ userId: 3, name: 'Work', tokenHash: sha256(res.rawToken), projectId: null });
    expect((res as { tokenHash?: string }).tokenHash).toBeUndefined();
  });

  it('create for a project needs read access to it', async () => {
    const { svc, access } = build();
    access.assertProject.mockRejectedValueOnce(new ForbiddenException());
    await expect(svc.create(3, 'P', 12)).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.assertProject).toHaveBeenCalledWith(3, 12, Access.READ);
  });

  it('findAll never returns the hash; remove is scoped to the owner', async () => {
    const { svc, repo } = build();
    repo.find.mockResolvedValue([{ id: 1, userId: 3, name: 'n', tokenHash: 'HASH' }]);
    expect(JSON.stringify(await svc.findAll(3))).not.toContain('HASH');
    repo.findOneBy.mockResolvedValue(null);
    await expect(svc.remove(1, 4)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.findOneBy).toHaveBeenCalledWith({ id: 1, userId: 4 });
  });

  it('names the project a feed covers, archived too, but not one the user cannot open any more', async () => {
    const { svc, repo } = build();
    repo.find.mockResolvedValue([
      { id: 1, name: 'a', projectId: 12 },
      { id: 2, name: 'b', projectId: 13 },
      { id: 3, name: 'c', projectId: null },
    ]);
    expect((await svc.findAll(3)).map((f) => [f.projectId, f.project])).toEqual([
      [12, { id: 12, name: 'Home', archived: true }],
      [13, null],
      [null, null],
    ]);
  });

  it('render rejects malformed and unknown tokens without hitting the feed', async () => {
    expect(await build().svc.render('noa_abc', NOW)).toBeNull();
    const { svc, repo } = build({ owner: null });
    expect(await svc.render(TOKEN, NOW)).toBeNull();
    expect(repo.manager.query.mock.calls[0][1]).toEqual([sha256(TOKEN)]);
    expect(repo.manager.query.mock.calls[0][0]).toContain('isLocked = 0');
    expect(repo.manager.query.mock.calls[0][0]).toContain('f.suspendedAt IS NULL');
  });

  it('a password reset stops the feeds that still work; only the owner resumes one', async () => {
    const { svc, repo } = build();
    repo.update.mockResolvedValueOnce({ affected: 2 });
    expect(await svc.suspendAll(3)).toBe(2);
    expect(repo.update).toHaveBeenCalledWith({ userId: 3, suspendedAt: IsNull() }, { suspendedAt: expect.any(Date) });
    repo.findOneBy.mockResolvedValue(null);
    await expect(svc.resume(1, 4)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.findOneBy).toHaveBeenCalledWith({ id: 1, userId: 4 });
    repo.findOneBy.mockResolvedValue({ id: 1, userId: 3 });
    await svc.resume(1, 3);
    expect(repo.update).toHaveBeenLastCalledWith(1, { suspendedAt: null });
  });

  it('render lists visible open tasks as all-day events on their own day in every zone', async () => {
    const { svc, qb, repo } = build({
      tasks: [
        {
          id: 7,
          title: 'Pay rent',
          description: 'Bank',
          dueDate: new Date('2026-12-02T12:00:00Z'),
          startDate: new Date('2026-11-30T12:00:00Z'),
          updatedAt: new Date('2026-11-20T08:00:00Z'),
        },
      ],
    });
    const ics = (await svc.render(TOKEN, NOW)) as string;
    expect(ics).toContain('X-WR-CALNAME:Work');
    expect(ics).toContain('UID:task-7@noagenda');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261130');
    expect(ics).toContain('DTEND;VALUE=DATE:20261203');
    expect(ics).toContain('URL:https://noa.example/tasks/7');
    const where = qb.andWhere.mock.calls.map((c) => String(c[0])).join(' ');
    expect(where).toContain(':uid');
    expect(where).toContain("!= 'done'");
    expect(repo.update).toHaveBeenCalledWith(4, { lastUsedAt: NOW });
  });

  it('a project feed the owner lost access to is empty, not an error', async () => {
    const { svc, qb } = build({
      owner: { feedId: 4, feedName: 'P', projectId: 12, userId: 3, timezone: null, lastUsedAt: null },
      level: Access.NONE,
    });
    const ics = (await svc.render(TOKEN, NOW)) as string;
    expect(ics).not.toContain('BEGIN:VEVENT');
    expect(qb.getMany).not.toHaveBeenCalled();
  });

  it('a project feed is limited to the project subtree, also for repeat cycles', async () => {
    const { svc, qb, tasks } = build({
      owner: { feedId: 4, feedName: 'P', projectId: 12, userId: 3, timezone: 'UTC', lastUsedAt: NOW },
      subtree: [13, 14],
    });
    tasks.occurrences.mockResolvedValue([
      { taskId: 13, title: 'In', dueDate: new Date('2026-12-05T12:00:00Z'), startDate: null, status: 'open' },
      { taskId: 99, title: 'Out', dueDate: new Date('2026-12-06T12:00:00Z'), startDate: null, status: 'open' },
    ] as never);
    const ics = (await svc.render(TOKEN, NOW)) as string;
    const ids = qb.andWhere.mock.calls.find((c) => String(c[0]).includes(':...ids'))?.[1];
    expect(ids).toEqual({ ids: [12, 13, 14] });
    expect(ics).toContain('UID:task-13-20261205@noagenda');
    expect(ics).not.toContain('Out');
  });

  it('timed tasks become timed events; a timed start spans to the due time', async () => {
    const { svc, tasks } = build({
      tasks: [
        { id: 1, title: 'Call', dueDate: new Date('2026-12-05T13:00:00Z'), dueHasTime: true },
        {
          id: 2,
          title: 'Workshop',
          startDate: new Date('2026-12-06T08:00:00Z'),
          startHasTime: true,
          dueDate: new Date('2026-12-06T11:00:00Z'),
          dueHasTime: true,
        },
        // A whole-day start with a timed due: the event is at the due time only.
        {
          id: 3,
          title: 'Mixed',
          startDate: new Date('2026-12-01T12:00:00Z'),
          startHasTime: false,
          dueDate: new Date('2026-12-07T15:00:00Z'),
          dueHasTime: true,
        },
      ],
    });
    tasks.occurrences.mockResolvedValue([
      {
        taskId: 1,
        title: 'Call',
        dueDate: new Date('2026-12-12T13:00:00Z'),
        dueHasTime: true,
        startDate: null,
        status: 'open',
      },
    ] as never);
    const ics = (await svc.render(TOKEN, NOW)) as string;
    const event = (uid: string) =>
      ics.slice(ics.indexOf(`UID:${uid}`), ics.indexOf('END:VEVENT', ics.indexOf(`UID:${uid}`)));
    expect(event('task-1@noagenda')).toContain('DTSTART:20261205T130000Z\r\nDTEND:20261205T133000Z');
    expect(event('task-2@noagenda')).toContain('DTSTART:20261206T080000Z\r\nDTEND:20261206T110000Z');
    expect(event('task-3@noagenda')).toContain('DTSTART:20261207T150000Z\r\nDTEND:20261207T153000Z');
    expect(event('task-1-20261212@noagenda')).toContain('DTSTART:20261212T130000Z');
  });
});
