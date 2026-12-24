import { TaskReminderService } from '../task-reminder.service';
import { NodeStatus } from '../../node/node.entity';
import type { Repository } from 'typeorm';
import type { DomainEvents } from '../../../common/domain-events';
import type { TaskReminder } from '../task-reminder.entity';
import type { NotificationService } from '../../notification/notification.service';
import type { TaskAssigneeService } from '../../task-assignee/task-assignee.service';
import { asMock, type Mocks } from '../../../common/__tests__/test-utils';

const reminder = (over: Record<string, unknown> = {}, node: Record<string, unknown> = {}) => ({
  id: 1,
  reminderDate: new Date('2026-01-01T10:00:00Z'),
  createdBy: 5,
  sentAt: null,
  node: { id: 20, title: 'Pay rent', status: NodeStatus.OPEN, isArchived: false, createdBy: 8, ...node },
  ...over,
});

function build(due: object[], claimResults: number[] = [], archivedAbove: number[] = []) {
  const repo: Mocks = {
    find: jest.fn(async ({ take }: { take: number }) => due.splice(0, take)),
    update: jest.fn(async () => ({ affected: claimResults.shift() ?? 1 })),
  };
  // archivedRootsOf: an archived project above the given tasks
  const manager: Mocks = {
    query: jest.fn(async (_sql: string, ids: number[]) =>
      ids.filter((id) => archivedAbove.includes(id)).map((start) => ({ start, id: 1, type: 'project', title: 'P' })),
    ),
  };
  const notifications: Mocks = { notify: jest.fn(async () => true) };
  const events: Mocks = { on: jest.fn() };
  const assignees: Mocks = { findByTask: jest.fn(async () => [{ user: { id: 9 } }, { user: { id: 10 } }]) };
  return {
    svc: new TaskReminderService(
      asMock<Repository<TaskReminder>>({ ...repo, manager }),
      asMock<NotificationService>(notifications),
      asMock<TaskAssigneeService>(assignees),
      asMock<DomainEvents>(events),
    ),
    repo,
    manager,
    notifications,
    assignees,
  };
}

describe('TaskReminderService.sendDue', () => {
  it('queries only unsent reminders that are due', async () => {
    const { svc, repo } = build([]);
    const now = new Date('2026-01-01T10:05:00Z');
    await svc.sendDue(now);
    const where = (repo.find.mock.calls[0][0] as { where: { sentAt: unknown; reminderDate: { value: Date } } }).where;
    expect(where.sentAt).toBeDefined();
    expect(where.reminderDate.value).toEqual(now);
  });

  it('notifies the person who set the reminder and marks it sent', async () => {
    const { svc, repo, notifications } = build([reminder()]);
    expect(await svc.sendDue()).toBe(1);
    expect(repo.update).toHaveBeenCalledWith(
      { id: 1, sentAt: expect.anything() },
      { sentAt: expect.any(Date), missed: false },
    );
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'task_reminder', recipients: [5], actorId: null, nodeId: 20, title: 'Pay rent' }),
    );
  });

  it('falls back to the task creator and assignees when the reminder has no owner', async () => {
    const { svc, notifications } = build([reminder({ createdBy: null })]);
    await svc.sendDue();
    expect((notifications.notify.mock.calls[0][0] as { recipients: number[] }).recipients).toEqual([8, 9, 10]);
  });

  it('does nothing for a reminder another run already claimed', async () => {
    const { svc, notifications } = build([reminder()], [0]);
    expect(await svc.sendDue()).toBe(0);
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('marks but does not announce reminders for finished or archived tasks', async () => {
    const { svc, repo, notifications } = build([
      reminder({ id: 1 }, { status: NodeStatus.DONE }),
      reminder({ id: 2 }, { isArchived: true }),
      { ...reminder({ id: 3 }), node: null }, // in the trash
    ]);
    expect(await svc.sendDue()).toBe(0);
    // Those of an archived or trashed task can still go out when it comes back.
    expect(repo.update.mock.calls.map(([, set]) => (set as { missed: boolean }).missed)).toEqual([false, true, true]);
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('does not announce reminders for tasks inside an archived project', async () => {
    const { svc, notifications } = build([reminder({ id: 3 }, { id: 30 })], [], [30]);
    expect(await svc.sendDue()).toBe(0);
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('goes on until none is left: many share a popular time', async () => {
    const { svc, notifications } = build(Array.from({ length: 250 }, (_, i) => reminder({ id: i + 1 })));
    expect(await svc.sendDue()).toBe(250);
    expect(notifications.notify).toHaveBeenCalledTimes(250);
  });

  it('leaves a reminder for the next check when the notification could not be stored', async () => {
    const { svc, repo, notifications } = build([reminder({ id: 1 }), reminder({ id: 2 })]);
    notifications.notify.mockResolvedValue(false);
    expect(await svc.sendDue()).toBe(0);
    expect(repo.update).toHaveBeenLastCalledWith(1, { sentAt: null });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('rearm: only those missed in the last week, at and below the node', async () => {
    const { svc, manager } = build([]);
    manager.query.mockImplementation(async (sql: string, ids: number[]) =>
      sql.startsWith('SELECT') && ids.includes(20) ? [{ id: 21 }] : [],
    );
    await svc.rearm(20);
    const [sql, params] = manager.query.mock.calls.at(-1) as [string, [Date, ...number[]]];
    expect(sql).toMatch(/SET sentAt = NULL, missed = 0\s+WHERE missed = 1 AND reminderDate > \?/);
    expect(params.slice(1)).toEqual([20, 21]);
    expect(Date.now() - params[0].getTime()).toBeCloseTo(7 * 86400000, -4);
  });

  it('does not run twice at the same time', async () => {
    const { svc, repo } = build([reminder()]);
    const first = svc.sendDue();
    expect(await svc.sendDue()).toBe(0);
    await first;
    expect(repo.find).toHaveBeenCalledTimes(1);
  });
});
