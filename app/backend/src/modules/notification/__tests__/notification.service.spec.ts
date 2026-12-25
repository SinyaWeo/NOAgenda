import { AccountService } from '../../account/account.service';
import type { Mocks } from '../../../common/__tests__/test-utils';
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { NotificationService, notificationPath } from '../notification.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Notification } from '../notification.entity';
import { UserService } from '../../user/user.service';
import { Access, NodeAccessService } from '../../node/node-access.service';
import { Translator } from '../../../i18n/translator.service';
import { realTranslator } from '../../../i18n/__tests__/fake-i18n';

describe('NotificationService', () => {
  const onDeletionStopped = jest.fn();
  let service: NotificationService;
  let module: TestingModule;

  beforeEach(async () => {
    module = await Test.createTestingModule({
      providers: [
        NotificationService,
        {
          provide: UserService,
          useValue: {
            languagesOf: jest.fn(async (ids: number[]) => new Map(ids.map((i) => [i, i === 3 ? 'cs' : 'en']))),
          },
        },
        { provide: Translator, useValue: realTranslator() },
        { provide: AccountService, useValue: { onDeletionStopped } },
        { provide: NodeAccessService, useValue: { level: jest.fn(async () => Access.READ) } },
        {
          provide: getRepositoryToken(Notification),
          useValue: {
            find: jest.fn(),
            findOne: jest.fn(),
            create: jest.fn((x) => x),
            save: jest.fn(async (x: object[]) => x.map((n, i) => ({ id: 100 + i, ...n }))),
          },
        },
      ],
    }).compile();
    service = module.get<NotificationService>(NotificationService);
  });

  it('tells whose deletion could not be carried out, and leads to where it can be asked for again', async () => {
    service.onModuleInit();
    const tell = onDeletionStopped.mock.calls[0][0] as (userId: number) => void;
    tell(3);
    await new Promise((r) => setImmediate(r));
    const { save } = module.get(getRepositoryToken(Notification)) as Mocks;
    expect(save).toHaveBeenCalledWith([expect.objectContaining({ type: 'deletion_stopped' })]);
    expect(notificationPath({ type: 'deletion_stopped', kind: 'account', nodeId: null })).toBe(
      '/user/settings/deletion',
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('lists only the newest', async () => {
    const { find } = module.get(getRepositoryToken(Notification)) as Mocks;
    await service.findAll(2);
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ order: { createdAt: 'DESC', id: 'DESC' }, take: 100 }));
  });

  it('a webhook that was switched off leads to where it can be turned on again', () => {
    const n = { type: 'webhook_disabled' as const, kind: 'webhook' as const };
    expect(notificationPath({ ...n, nodeId: null })).toBe('/user/settings/webhooks');
    expect(notificationPath({ ...n, nodeId: 10 })).toBe('/projects/10/settings/webhooks');
    expect(notificationPath({ type: 'team_added', kind: 'team', nodeId: null, teamId: 3 })).toBe('/teams/3');
  });

  describe('notify', () => {
    const event = {
      type: 'task_assigned' as const,
      actorId: 1,
      actorName: 'ann',
      nodeId: 9,
      kind: 'task' as const,
      title: 'Write docs',
    };
    const repo = () => module.get(getRepositoryToken(Notification)) as Mocks;

    it('creates one notification per recipient, without duplicates, the actor or empty ids', async () => {
      await service.notify({ ...event, recipients: [2, 2, 3, 1, null, undefined] });
      const saved = repo().save.mock.calls[0][0];
      expect(saved.map((n: { user: { id: number } }) => n.user.id)).toEqual([2, 3]);
      expect(saved[0]).toMatchObject({
        type: 'task_assigned',
        nodeId: 9,
        message: 'ann assigned you to "Write docs"',
      });
      expect(JSON.parse(saved[0].params)).toEqual({ actor: 'ann', title: 'Write docs', kind: 'task' });
    });

    it('leaves out people who can no longer read it, except whoever a project was transferred away from', async () => {
      const access = module.get(NodeAccessService) as unknown as Mocks;
      access.level.mockImplementation(async (id: number) => (id === 2 ? Access.NONE : Access.READ));
      await service.notify({ ...event, recipients: [2, 3] });
      expect(repo().save.mock.calls[0][0].map((n: { user: { id: number } }) => n.user.id)).toEqual([3]);
      await service.notify({ ...event, type: 'project_transferred_away', kind: 'project', recipients: [2] });
      expect(repo().save.mock.calls[1][0]).toHaveLength(1);
    });

    it("writes each notification's message in that recipient's own language", async () => {
      await service.notify({ ...event, recipients: [2, 3] });
      const [en, cs] = repo().save.mock.calls[0][0];
      expect(en.message).toBe('ann assigned you to "Write docs"');
      expect(cs.message).toBe('ann vás přiřadil(a) k úkolu „Write docs“');
    });

    it('words a system reminder without an actor and keeps the owner as recipient', async () => {
      await service.notify({
        type: 'task_reminder',
        actorId: null,
        nodeId: 9,
        kind: 'task',
        title: 'Pay rent',
        recipients: [4],
      });
      const saved = repo().save.mock.calls[0][0];
      expect(saved[0]).toMatchObject({ type: 'task_reminder', message: 'Reminder: "Pay rent"' });
      expect(saved.map((n: { user: { id: number } }) => n.user.id)).toEqual([4]);
    });

    it('does nothing when nobody is left to notify', async () => {
      await service.notify({ ...event, recipients: [1, null] });
      expect(repo().save).not.toHaveBeenCalled();
    });

    it('never throws when saving fails', async () => {
      repo().save.mockRejectedValueOnce(new Error('db down'));
      await expect(service.notify({ ...event, recipients: [2] })).resolves.toBe(false);
      await expect(service.notify({ ...event, recipients: [2] })).resolves.toBe(true);
    });

    it("tells listeners (notification channels) what was stored, in each recipient's language", async () => {
      const seen: unknown[] = [];
      service.onCreated((c) => seen.push(...c));
      service.onCreated(() => {
        throw new Error('a broken listener does not stop the others or the action');
      });
      await service.notify({ ...event, recipients: [2, 3] });
      expect(seen).toEqual([
        {
          id: 100,
          userId: 2,
          type: 'task_assigned',
          message: 'ann assigned you to "Write docs"',
          language: 'en',
          nodeId: 9,
          kind: 'task',
        },
        {
          id: 101,
          userId: 3,
          type: 'task_assigned',
          message: 'ann vás přiřadil(a) k úkolu „Write docs“',
          language: 'cs',
          nodeId: 9,
          kind: 'task',
        },
      ]);
    });

    it('keeps the fallback message within the column length', async () => {
      await service.notify({ ...event, title: 'x'.repeat(500), actorName: 'y'.repeat(500), recipients: [2] });
      expect(repo().save.mock.calls[0][0][0].message.length).toBeLessThanOrEqual(255);
    });
  });
});
