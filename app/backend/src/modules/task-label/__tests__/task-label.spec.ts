import type { DomainEvents } from '../../../common/domain-events';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { TaskLabelController } from '../task-label.controller';
import { TaskLabelService } from '../task-label.service';
import type { TaskLabel } from '../task-label.entity';
import type { Repository } from 'typeorm';
import type { TaskService } from '../../task/task.service';
import type { NodeAccessService } from '../../node/node-access.service';
import type { LabelService } from '../../label/label.service';
import { asMock, authReq, type Mocks } from '../../../common/__tests__/test-utils';

const req = authReq(2);

describe('TaskLabelController', () => {
  let repo: Mocks;
  let events: Mocks;
  let tasks: Mocks;
  let access: Mocks;
  let labels: Mocks;
  let service: TaskLabelService;
  let controller: TaskLabelController;

  beforeEach(() => {
    repo = {
      find: jest.fn(async () => [{ id: 1 }]),
      create: jest.fn((x: object) => x),
      save: jest.fn(async () => ({ id: 9 })),
      delete: jest.fn(async () => ({ affected: 1 })),
    };
    events = { emit: jest.fn() };
    tasks = { findById: jest.fn(async () => ({ id: 7 })) };
    access = { assertRead: jest.fn(), assertWrite: jest.fn() };
    labels = { findById: jest.fn(async () => ({ id: 4, createdBy: 2 })) };
    service = new TaskLabelService(
      asMock<Repository<TaskLabel>>(repo),
      asMock<LabelService>(labels),
      asMock<DomainEvents>(events),
    );
    controller = new TaskLabelController(service, asMock<TaskService>(tasks), asMock<NodeAccessService>(access));
  });

  it('findAll asserts read and returns labels', async () => {
    await expect(controller.findAll(7, req)).resolves.toEqual([{ id: 1 }]);
    expect(access.assertRead).toHaveBeenCalledWith(2, 7);
  });

  it('findAll 404 on missing task', async () => {
    tasks.findById.mockResolvedValue(null);
    await expect(controller.findAll(7, req)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('add attaches the caller own label after assertWrite', async () => {
    await expect(controller.add(7, { labelId: 4 }, req)).resolves.toEqual({ id: 9 });
    expect(access.assertWrite).toHaveBeenCalledWith(2, 7);
    expect(repo.save).toHaveBeenCalledWith({ node: { id: 7 }, label: { id: 4 } });
  });

  it("add returns 404 for another user's label", async () => {
    labels.findById.mockResolvedValue({ id: 4, createdBy: 99 });
    await expect(controller.add(7, { labelId: 4 }, req)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('add attaches a built-in label (no owner) for anyone with write access', async () => {
    labels.findById.mockResolvedValue({ id: 4, createdBy: null, builtinKey: 'urgent', title: 'Urgent' });
    await expect(controller.add(7, { labelId: 4 }, req)).resolves.toEqual({ id: 9 });
    expect(repo.save).toHaveBeenCalledWith({ node: { id: 7 }, label: { id: 4 } });
  });

  it('add returns 404 for a nonexistent label', async () => {
    labels.findById.mockResolvedValue(null);
    await expect(controller.add(7, { labelId: 4 }, req)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('add does not look up labels when write is denied', async () => {
    access.assertWrite.mockRejectedValue(new ForbiddenException());
    await expect(controller.add(7, { labelId: 4 }, req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(labels.findById).not.toHaveBeenCalled();
  });

  it('add 404 on missing task', async () => {
    tasks.findById.mockResolvedValue(null);
    await expect(controller.add(7, { labelId: 4 }, req)).rejects.toBeInstanceOf(NotFoundException);
    expect(access.assertWrite).not.toHaveBeenCalled();
  });

  it('remove asserts write and delegates', async () => {
    await controller.remove(7, 4, req);
    expect(access.assertWrite).toHaveBeenCalledWith(2, 7);
    expect(repo.delete).toHaveBeenCalledWith({ node: { id: 7 }, label: { id: 4 } });
    expect(events.emit).toHaveBeenCalledWith(expect.objectContaining({ undo: { labelId: 4, added: false } }));
  });

  it('remove records nothing for a label that was not on the task: the entry would name anybody’s label', async () => {
    repo.delete.mockResolvedValue({ affected: 0 });
    await controller.remove(7, 4, req);
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('remove is blocked when write is denied', async () => {
    access.assertWrite.mockRejectedValue(new ForbiddenException());
    await expect(controller.remove(7, 4, req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.delete).not.toHaveBeenCalled();
  });
});
