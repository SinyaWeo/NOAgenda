import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { UserService } from '../user.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { User } from '../user.entity';
import { UserRole } from '../user-role.enum';
import { asMock } from '../../../common/__tests__/test-utils';

describe('UserService', () => {
  let service: UserService;
  let repo: { find: jest.Mock; findOne: jest.Mock };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        {
          provide: getRepositoryToken(User),
          useValue: { find: jest.fn(), findOne: jest.fn() },
        },
      ],
    }).compile();
    service = module.get<UserService>(UserService);
    repo = module.get(getRepositoryToken(User));
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('assertActive', () => {
    it('passes for an existing unlocked user', async () => {
      repo.findOne.mockResolvedValue({ id: 5, isLocked: false });
      await expect(service.assertActive(5)).resolves.toBeUndefined();
    });

    it.each([null, { id: 5, isLocked: true }])('throws 404 for %j', async (row) => {
      repo.findOne.mockResolvedValue(row);
      await expect(service.assertActive(5)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('activeOwner (who may be given projects)', () => {
    it('takes an active account, also an invited one that was activated', async () => {
      for (const row of [
        { id: 5, isLocked: false },
        { id: 5, isLocked: false, invitedAt: new Date(), isEmailConfirmed: true },
      ]) {
        jest.spyOn(service, 'findById').mockResolvedValue(row && asMock<User>(row));
        await expect(service.activeOwner(5)).resolves.toBe(row);
      }
    });

    it.each([
      null,
      { id: 5, isLocked: true },
      { id: 5, isLocked: false, invitedAt: new Date(), isEmailConfirmed: false },
      { id: 5, isLocked: false, confirmBy: new Date(), isEmailConfirmed: false },
    ])('refuses %j', async (row) => {
      jest.spyOn(service, 'findById').mockResolvedValue(row && asMock<User>(row));
      await expect(service.activeOwner(5)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('the last administrator', () => {
    const build = (admins: { id: number; isLocked: number }[]) => {
      const update = jest.fn(async () => undefined);
      const query = jest.fn(async (_sql: string) => admins);
      const tx = { query, getRepository: () => ({ update }) };
      const manager = { transaction: jest.fn(async (_level: string, fn: (m: object) => unknown) => fn(tx)) };
      const svc = new UserService(asMock({ manager }));
      jest.spyOn(svc, 'findById').mockResolvedValue(null);
      return { svc, update, query };
    };

    it.each([
      ['is the only one', [{ id: 1, isLocked: 0 }]],
      [
        'has only a locked colleague',
        [
          { id: 1, isLocked: 0 },
          { id: 2, isLocked: 1 },
        ],
      ],
    ])('cannot be demoted or locked when it %s', async (_name, admins) => {
      const { svc, update, query } = build(admins);
      await expect(svc.setRole(1, UserRole.USER)).rejects.toBeInstanceOf(ConflictException);
      await expect(svc.setLocked(1, true)).rejects.toBeInstanceOf(ConflictException);
      expect(update).not.toHaveBeenCalled();
      expect(query.mock.calls[0]?.[0]).toContain('FOR UPDATE');
    });

    it('others can be: an ordinary user, or an administrator who leaves a working one behind', async () => {
      const { svc, update } = build([
        { id: 1, isLocked: 0 },
        { id: 2, isLocked: 0 },
      ]);
      await svc.setLocked(9, true);
      await svc.setRole(1, UserRole.USER);
      expect(update.mock.calls).toEqual([
        [9, { isLocked: true }],
        [1, { role: UserRole.USER }],
      ]);
    });
  });
});
