import { NotFoundException } from '@nestjs/common';
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { authReq } from '../../../common/__tests__/test-utils';
import { NotificationController } from '../notification.controller';
import { NotificationService } from '../notification.service';

describe('NotificationController', () => {
  let controller: NotificationController;
  let service: NotificationService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [NotificationController],
      providers: [
        {
          provide: NotificationService,
          useValue: { findAll: jest.fn(), findById: jest.fn() },
        },
      ],
    }).compile();
    controller = module.get<NotificationController>(NotificationController);
    service = module.get<NotificationService>(NotificationService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it("someone else's notification is as if it did not exist", async () => {
    jest.mocked(service.findById).mockResolvedValue({ id: 4, user: { id: 9 } } as never);
    await expect(controller.findById(4, authReq(2))).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.markAsRead(4, authReq(2))).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.remove(4, authReq(2))).rejects.toBeInstanceOf(NotFoundException);
  });
});
