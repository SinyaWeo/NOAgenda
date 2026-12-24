import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ReactionController } from '../reaction.controller';
import { ReactionService } from '../reaction.service';
import type { Reaction } from '../reaction.entity';
import { ReactionDto } from '../dto/reaction.dto';
import type { Repository } from 'typeorm';
import type { NodeAccessService } from '../../node/node-access.service';
import { asMock, authReq, invalid, validBody, type Mocks } from '../../../common/__tests__/test-utils';

const req = authReq(2);

describe('ReactionService', () => {
  let repo: Mocks;
  let svc: ReactionService;
  beforeEach(() => {
    repo = {
      find: jest.fn(async () => []),
      findOne: jest.fn(async () => null),
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => ({ id: 1, ...x })),
      delete: jest.fn(),
    };
    svc = new ReactionService(asMock<Repository<Reaction>>(repo));
  });

  it('findAll filters by entity', async () => {
    await svc.findAll('task', 7);
    expect(repo.find).toHaveBeenCalledWith({ where: { entityType: 'task', entityId: 7 } });
  });

  it('upsert creates a reaction scoped to the user', async () => {
    await svc.upsert(2, 'task', 7, '👍');
    expect(repo.findOne).toHaveBeenCalledWith({
      where: { userId: 2, entityType: 'task', entityId: 7, reaction: '👍' },
    });
    expect(repo.create).toHaveBeenCalledWith({ userId: 2, entityType: 'task', entityId: 7, reaction: '👍' });
  });

  it('upsert is idempotent: reuses an existing reaction', async () => {
    const existing = { id: 3, userId: 2 };
    repo.findOne.mockResolvedValue(existing);
    await svc.upsert(2, 'task', 7, '👍');
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).toHaveBeenCalledWith(existing);
  });

  it('remove deletes by id and throws NotFound when missing', async () => {
    repo.findOne.mockResolvedValue({ id: 4 });
    await svc.remove(2, 'task', 7, '👍');
    expect(repo.delete).toHaveBeenCalledWith(4);
    repo.findOne.mockResolvedValue(null);
    await expect(svc.remove(2, 'task', 7, '👍')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ReactionController', () => {
  let service: Mocks;
  let access: Mocks;
  let controller: ReactionController;
  beforeEach(() => {
    service = { findAll: jest.fn(async () => []), upsert: jest.fn(async () => ({ id: 1 })), remove: jest.fn() };
    access = { assertRead: jest.fn(), assertTokenCovers: jest.fn(), assertNotArchived: jest.fn() };
    controller = new ReactionController(asMock<ReactionService>(service), asMock<NodeAccessService>(access));
  });

  it('findAll asserts read and lists reactions', async () => {
    await controller.findAll('task', invalid<number>('7'), req);
    expect(access.assertRead).toHaveBeenCalledWith(2, 7);
    expect(service.findAll).toHaveBeenCalledWith('task', 7);
  });

  it.each<[string | undefined, unknown]>([
    ['comment', 7],
    ['task', 'abc'],
    ['task', 0],
    ['task', 1.5],
    [undefined, 7],
  ])('findAll rejects entityType=%s entityId=%s', async (type, id) => {
    await expect(controller.findAll(invalid<string>(type), invalid<number>(id), req)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(service.findAll).not.toHaveBeenCalled();
  });

  it('findAll forbids reading reactions of unreadable entities', async () => {
    access.assertRead.mockRejectedValue(new ForbiddenException());
    await expect(controller.findAll('project', 7, req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.findAll).not.toHaveBeenCalled();
  });

  it('refuses reacting to (or un-reacting on) something archived', async () => {
    access.assertNotArchived.mockRejectedValue(new ConflictException());
    const body: ReactionDto = { entityType: 'task', entityId: 7, reaction: '👍' };
    await expect(controller.upsert(body, req)).rejects.toBeInstanceOf(ConflictException);
    await expect(controller.remove(body, req)).rejects.toBeInstanceOf(ConflictException);
    expect(service.upsert).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('upsert uses the requesting user, not a body-supplied one', async () => {
    await controller.upsert(invalid<ReactionDto>({ entityType: 'task', entityId: 7, reaction: '👍', userId: 99 }), req);
    expect(service.upsert).toHaveBeenCalledWith(2, 'task', 7, '👍');
  });

  it('upsert asserts read access first', async () => {
    access.assertRead.mockRejectedValue(new ForbiddenException());
    await expect(controller.upsert({ entityType: 'task', entityId: 7, reaction: 'x' }, req)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.upsert).not.toHaveBeenCalled();
  });

  it('remove scopes to the requesting user', async () => {
    await controller.remove({ entityType: 'project', entityId: 7, reaction: 'x' }, req);
    expect(service.remove).toHaveBeenCalledWith(2, 'project', 7, 'x');
  });
});

describe('ReactionDto', () => {
  const valid = { entityType: 'task', entityId: 7, reaction: '👍' };

  it('accepts a reaction and turns a numeric string into the id', async () => {
    expect(await validBody(ReactionDto, { ...valid, entityId: '7' })).toEqual(valid);
    expect(await validBody(ReactionDto, { ...valid, reaction: 'x'.repeat(100) })).toBeTruthy();
  });

  it.each<[string, unknown]>([
    ['no body', undefined],
    ['another entity type', { ...valid, entityType: 'comment' }],
    ['a bad id', { ...valid, entityId: 'abc' }],
    ['id 0', { ...valid, entityId: 0 }],
    ['an empty reaction', { ...valid, reaction: '' }],
    ['a blank reaction', { ...valid, reaction: '   ' }],
    ['a reaction that is too long', { ...valid, reaction: 'x'.repeat(101) }],
    ['a reaction that is not text', { ...valid, reaction: 5 }],
    ['an unknown field', { ...valid, userId: 99 }],
  ])('rejects %s', async (_name, body) => {
    await expect(validBody(ReactionDto, body)).rejects.toBeInstanceOf(BadRequestException);
  });
});
