import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { MAX_WEBHOOKS, WebhookService } from '../webhook.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Webhook } from '../webhook.entity';

describe('WebhookService', () => {
  let service: WebhookService;
  const repo = {
    find: jest.fn(),
    findOne: jest.fn(),
    countBy: jest.fn(),
    update: jest.fn(),
    create: jest.fn((x) => x),
    save: jest.fn((x) => x),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WebhookService,
        {
          provide: getRepositoryToken(Webhook),
          useValue: repo,
        },
      ],
    }).compile();
    service = module.get<WebhookService>(WebhookService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('a password reset switches off the working webhooks of the user and those they answer for in projects', async () => {
    repo.update.mockResolvedValueOnce({ affected: 1 }).mockResolvedValueOnce({ affected: 2 });
    expect(await service.suspendAll(7)).toBe(3);
    const off = { active: false, suspendedAt: expect.any(Date) };
    expect(repo.update.mock.calls).toEqual([
      [{ userId: 7, active: true }, off],
      [{ createdBy: 7, active: true }, off],
    ]);
  });

  it('allows MAX_WEBHOOKS per user and per project, counted apart', async () => {
    repo.countBy.mockResolvedValue(MAX_WEBHOOKS - 1);
    await expect(service.create({ url: 'https://x.example', userId: 7 })).resolves.toBeDefined();
    expect(repo.countBy).toHaveBeenLastCalledWith({ userId: 7 });

    repo.save.mockClear();
    repo.countBy.mockResolvedValue(MAX_WEBHOOKS);
    await expect(service.create({ url: 'https://x.example', projectId: 3, createdBy: 7 })).rejects.toThrow(
      'At most 20',
    );
    expect(repo.countBy).toHaveBeenLastCalledWith({ projectId: 3 });
    expect(repo.save).not.toHaveBeenCalled();
  });
});
