import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { Repository } from 'typeorm';
import type { AuthUser } from '../../../common/auth-user';
import { asMock } from '../../../common/__tests__/test-utils';
import { runInRequest } from '../../../common/request-context';
import { assertTokenChangeRoom, defaultChangeLimit, TOKEN_PAUSED } from '../../../common/token-change-limit';
import type { NotificationService } from '../../notification/notification.service';
import type { ApiToken } from '../api-token.entity';
import { TokenChangeLimitGuard } from '../token-change-limit.guard';
import { TokenChangeLimitService } from '../token-change-limit.service';

function build(used = 0, affected = 1) {
  const qb = { update: jest.fn(), set: jest.fn(), where: jest.fn(), execute: jest.fn(async () => ({ affected })) };
  qb.update.mockReturnValue(qb);
  qb.set.mockReturnValue(qb);
  qb.where.mockReturnValue(qb);
  const repo = {
    createQueryBuilder: jest.fn(() => qb),
    manager: { query: jest.fn(async () => [{ n: String(used) }]) },
  };
  const notifications = { notify: jest.fn(async () => undefined) };
  const svc = new TokenChangeLimitService(
    asMock<Repository<ApiToken>>(repo),
    asMock<NotificationService>(notifications),
  );
  return { svc, repo, qb, notifications };
}

const token = (over: Partial<AuthUser['apiTokenChanges']> = {}): AuthUser => ({
  userId: 2,
  username: 'ann',
  role: 'user' as AuthUser['role'],
  viaApiToken: true,
  apiTokenId: 8,
  apiTokenName: 'agent',
  apiTokenChanges: { limit: 100, pausedAt: null, ...over },
});

describe('defaultChangeLimit', () => {
  it('reads TOKEN_CHANGE_LIMIT, 0 included, and ignores nonsense', () => {
    expect(defaultChangeLimit(undefined)).toBe(100);
    expect(defaultChangeLimit('250')).toBe(250);
    expect(defaultChangeLimit('0')).toBe(0);
    expect(defaultChangeLimit('-1')).toBe(100);
    expect(defaultChangeLimit('lots')).toBe(100);
    expect(defaultChangeLimit('')).toBe(100);
  });
});

describe('TokenChangeLimitService.admit', () => {
  it('lets the token through with what it has left', async () => {
    const { svc, repo } = build(40);
    await expect(svc.admit(token())).resolves.toBe(60);
    expect(repo.manager.query.mock.calls[0]).toEqual([expect.stringContaining('NOW(6) - INTERVAL 1 HOUR'), [8]]);
  });

  it('pauses it at the limit, tells the owner once, and refuses', async () => {
    const { svc, qb, notifications } = build(100);
    await expect(svc.admit(token())).rejects.toThrow(TOKEN_PAUSED);
    expect(qb.where).toHaveBeenCalledWith({ id: 8, pausedAt: expect.anything() });
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'token_paused', recipients: [2], actorId: null, nodeId: null, kind: 'token' }),
    );
  });

  it('does not notify again when another request paused it first', async () => {
    const { svc, notifications } = build(100, 0);
    await expect(svc.admit(token())).rejects.toThrow(ForbiddenException);
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('refuses a paused token without counting, and counts nothing without a limit', async () => {
    const paused = build();
    await expect(paused.svc.admit(token({ pausedAt: new Date() }))).rejects.toThrow(TOKEN_PAUSED);
    expect(paused.repo.manager.query).not.toHaveBeenCalled();
    const off = build(5000);
    await expect(off.svc.admit(token({ limit: 0 }))).resolves.toBeNull();
    expect(off.repo.manager.query).not.toHaveBeenCalled();
  });
});

describe('TokenChangeLimitGuard', () => {
  function context(user: AuthUser | undefined, method: string, needs?: string) {
    const reflector = asMock<Reflector>({ getAllAndOverride: jest.fn(() => needs) });
    const limits = { admit: jest.fn(async () => 7) };
    const guard = new TokenChangeLimitGuard(reflector, asMock<TokenChangeLimitService>(limits));
    const ctx = asMock<ExecutionContext>({
      switchToHttp: () => ({ getRequest: () => ({ user, method }) }),
      getHandler: () => undefined,
      getClass: () => undefined,
    });
    return { guard, ctx, limits };
  }

  it('checks changing requests of a token and keeps what is left', async () => {
    const user = token();
    const { guard, ctx, limits } = context(user, 'PUT');
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(limits.admit).toHaveBeenCalledWith(user);
    expect(user.apiTokenChangesLeft).toBe(7);
  });

  it('leaves reading, read-marked POSTs (the MCP endpoint), sessions and public routes alone', async () => {
    for (const [user, method, needs] of [
      [token(), 'GET', undefined],
      [token(), 'POST', 'read'],
      [{ ...token(), viaApiToken: false }, 'DELETE', undefined],
      [undefined, 'POST', undefined],
    ] as const) {
      const { guard, ctx, limits } = context(user as AuthUser | undefined, method, needs);
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(limits.admit).not.toHaveBeenCalled();
    }
  });
});

describe('assertTokenChangeRoom', () => {
  it('refuses a bulk change larger than what the token has left', () => {
    const user = { ...token(), apiTokenChangesLeft: 5 };
    runInRequest({ user }, () => {
      expect(() => assertTokenChangeRoom(5)).not.toThrow();
      expect(() => assertTokenChangeRoom(6)).toThrow('only 5 more changes');
    });
    runInRequest({ user: { ...token() } }, () => expect(() => assertTokenChangeRoom(500)).not.toThrow());
  });
});
