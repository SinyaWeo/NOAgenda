import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { LabelController } from '../label.controller';
import type { LabelService } from '../label.service';
import { asMock, authReq, type Mocks } from '../../../common/__tests__/test-utils';

const req = authReq(2);
const builtin = { id: 1, title: 'Urgent', color: '#ef4444', createdBy: null, builtinKey: 'urgent' };

describe('LabelController', () => {
  let service: Mocks;
  let controller: LabelController;

  beforeEach(() => {
    service = {
      findAll: jest.fn(async () => [builtin]),
      findById: jest.fn(async () => builtin),
      create: jest.fn(async (x) => ({ id: 9, ...x })),
      update: jest.fn(async () => builtin),
      remove: jest.fn(),
    };
    controller = new LabelController(asMock<LabelService>(service));
  });

  it('lists the labels of the caller (built-ins included by the service)', async () => {
    await expect(controller.findAll(req)).resolves.toEqual([builtin]);
    expect(service.findAll).toHaveBeenCalledWith(2);
  });

  it('anyone may read a built-in label', async () => {
    await expect(controller.findById(1, req)).resolves.toEqual(builtin);
  });

  it("another user's personal label is as if it did not exist", async () => {
    service.findById.mockResolvedValue({ id: 3, title: 'x', createdBy: 99, builtinKey: null });
    await expect(controller.findById(3, req)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.update(3, { title: 'x' }, req)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.remove(3, req)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('built-in labels cannot be renamed or deleted', async () => {
    await expect(controller.update(1, { title: 'Mine now' }, req)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.remove(1, req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.update).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('a created label is always personal (no builtinKey from the body)', async () => {
    const body = { title: 'mine', color: '#000000', builtinKey: 'urgent' } as { title: string; color: string };
    await controller.create(body, req);
    expect(service.create).toHaveBeenCalledWith({ title: 'mine', color: '#000000', createdBy: 2 });
  });
});
