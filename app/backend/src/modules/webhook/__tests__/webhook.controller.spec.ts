import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { NodeAccessService } from '../../node/node-access.service';
import { UserService } from '../../user/user.service';
import { SECRET_FOR_NEW_URL, WebhookController } from '../webhook.controller';
import { WebhookService } from '../webhook.service';
import { WebhookDispatcher } from '../webhook-dispatcher.service';
import { NotInDemoGuard } from '../../../common/guards/not-in-demo.guard';
import { authReq } from '../../../common/__tests__/test-utils';

describe('WebhookController', () => {
  let controller: WebhookController;
  let service: WebhookService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WebhookController],
      providers: [
        {
          provide: NodeAccessService,
          useValue: {
            assertRead: jest.fn(),
            assertWrite: jest.fn(),
            assertAdmin: jest.fn(),
            assertCanModify: jest.fn(),
            assertCanUseAsParent: jest.fn(),
            sanitize: jest.fn((x) => x),
          },
        },
        {
          provide: WebhookService,
          useValue: { findAll: jest.fn(), findById: jest.fn(), update: jest.fn(async (id, data) => ({ id, ...data })) },
        },
        { provide: WebhookDispatcher, useValue: { sendTest: jest.fn(), stillManaged: jest.fn(async () => false) } },
        {
          provide: UserService,
          useValue: {
            reachable: jest.fn(async (ids: number[]) => new Set(ids)),
            summaries: jest.fn(async () => new Map([[4, { id: 4, username: 'ben' }]])),
          },
        },
      ],
    }).compile();
    controller = module.get<WebhookController>(WebhookController);
    service = module.get<WebhookService>(WebhookService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('a project webhook names who set it up and says when it stopped; whoever saves it takes it over', async () => {
    const hook = { id: 7, url: 'https://example.com/h', event: '*', projectId: 10, createdBy: 4 };
    jest.mocked(service.findAll).mockResolvedValue([hook] as never);
    jest.mocked(service.findById).mockResolvedValue(hook as never);
    expect(await controller.findAll(authReq(1), '10')).toEqual([
      expect.objectContaining({ author: { id: 4, username: 'ben' }, stopped: true }),
    ]);
    await controller.update(7, { active: true }, authReq(1));
    expect(service.update).toHaveBeenCalledWith(7, {
      active: true,
      failureCount: 0,
      failingSince: null,
      droppedAt: null,
      suspendedAt: null,
      createdBy: 1,
    });
    // Any other change leaves one stopped by a password reset as it is.
    await controller.update(7, { secret: '' }, authReq(1));
    expect(service.update).toHaveBeenLastCalledWith(7, { secret: null, createdBy: 1 });
    await controller.update(7, { event: 'task.created' }, authReq(1));
    expect(service.update).toHaveBeenLastCalledWith(7, { event: 'task.created', createdBy: 1 });
  });

  describe('the signing secret is write-only', () => {
    const hook = { id: 5, url: 'https://example.com/h', event: '*', secret: 'plain-signing-secret', userId: 1 };
    const noSecret = { id: 6, url: 'https://example.com/h', event: '*', secret: null, userId: 1 };

    it('no response contains the secret, only whether one is set', async () => {
      jest.mocked(service.findById).mockResolvedValue(hook as never);
      jest.mocked(service.findAll).mockResolvedValue([hook, noSecret] as never);
      const one = await controller.findById(5, authReq(1));
      const all = await controller.findAll(authReq(1));
      for (const res of [one, ...all]) {
        expect(res).not.toHaveProperty('secret');
        expect(JSON.stringify(res)).not.toContain('plain-signing-secret');
      }
      expect(one).toMatchObject({ hasSecret: true });
      expect(all.map((w) => (w as { hasSecret?: boolean }).hasSecret)).toEqual([true, false]);
    });
  });

  it('a new address starts without the old failures, and needs the secret again', async () => {
    const hook = { id: 5, url: 'https://1.1.1.1/old', event: '*', secret: 's', userId: 1, failureCount: 19 };
    jest.mocked(service.findById).mockResolvedValue(hook as never);
    const url = 'https://1.1.1.1/new';
    await expect(controller.update(5, { url }, authReq(1))).rejects.toThrow(SECRET_FOR_NEW_URL);
    expect(service.update).not.toHaveBeenCalled();
    const fresh = { failureCount: 0, failingSince: null, lastError: null, lastStatus: null, lastDeliveryAt: null };
    for (const secret of ['again', null]) {
      await controller.update(5, { url, secret }, authReq(1));
      expect(service.update).toHaveBeenLastCalledWith(5, { url, secret, ...fresh });
    }
    // The address it has already is no change.
    await controller.update(5, { url: hook.url, event: 'task.created' }, authReq(1));
    expect(service.update).toHaveBeenLastCalledWith(5, { url: hook.url, event: 'task.created' });
  });

  it('none can be made, changed or tried on the demo', () => {
    for (const route of ['create', 'update', 'test'] as const)
      expect(Reflect.getMetadata('__guards__', WebhookController.prototype[route])).toContain(NotInDemoGuard);
  });
});
