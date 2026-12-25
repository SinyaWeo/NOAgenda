import { ForbiddenException } from '@nestjs/common';
import { asMock, authReq } from '../../../common/__tests__/test-utils';
import type { NodeAccessService } from '../../node/node-access.service';
import type { NodeService } from '../../node/node.service';
import type { TaskService } from '../../task/task.service';
import type { UserService } from '../../user/user.service';
import { TaskReminderController } from '../task-reminder.controller';
import type { TaskReminderService } from '../task-reminder.service';

function build(rows: { id: number; createdBy: number | null }[]) {
  const service = {
    findByTask: jest.fn(async () => rows),
    findOne: jest.fn(async (_task: number, id: number) => rows.find((r) => r.id === id) ?? null),
    remove: jest.fn(async () => undefined),
  };
  const users = { summaries: jest.fn(async (ids: number[]) => new Map(ids.map((id) => [id, { id }]))) };
  const ctrl = new TaskReminderController(
    asMock<TaskReminderService>(service),
    asMock<TaskService>({ findById: jest.fn(async () => ({ id: 7 })) }),
    asMock<NodeAccessService>({ assertRead: jest.fn(), assertWrite: jest.fn() }),
    asMock<NodeService>({}),
    asMock<UserService>(users),
  );
  return { ctrl, service };
}

describe('whose reminder it is', () => {
  const rows = [
    { id: 1, createdBy: 2 },
    { id: 2, createdBy: 3 },
    { id: 3, createdBy: null },
  ];

  it('the list says who set each one', async () => {
    const { ctrl } = build(rows);
    expect((await ctrl.findAll(7, authReq(2))).map((r) => r.owner)).toEqual([{ id: 2 }, { id: 3 }, null]);
  });

  it('only that person removes it; an old one without an owner is for anyone who may change the task', async () => {
    const { ctrl, service } = build(rows);
    await expect(ctrl.remove(7, 2, authReq(2))).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.remove).not.toHaveBeenCalled();
    await ctrl.remove(7, 1, authReq(2));
    await ctrl.remove(7, 3, authReq(2));
    await ctrl.remove(7, 99, authReq(2));
    expect(service.remove.mock.calls).toEqual([
      [7, 1],
      [7, 3],
    ]);
  });
});
