import { StreamableFile, type CallHandler, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { PublicUsersInterceptor, trimUsers } from '../interceptors/public-users.interceptor';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { User } from '../../modules/user/user.entity';
import { UserRole } from '../../modules/user/user-role.enum';

const fullUser = (): User =>
  Object.assign(new User(), {
    id: 9,
    username: 'bob',
    name: 'Bob',
    avatarUrl: '/a.png',
    email: 'bob@example.com',
    role: UserRole.ADMIN,
    isLocked: false,
    failedLoginAttempts: 3,
    totpEnabledAt: new Date('2026-12-01T10:00:00Z'),
  });
const PUBLIC = { id: 9, username: 'bob', name: 'Bob', avatarUrl: '/a.png' };

describe('PublicUsersInterceptor', () => {
  it('trims users nested anywhere (authors, team members, share entries) to the public fields', () => {
    const body = [
      { id: 1, content: 'hi', author: fullUser(), createdAt: new Date(0) },
      { id: 2, team: { members: [{ role: 'member', user: fullUser() }] } },
    ];
    expect(trimUsers(body)).toEqual([
      { id: 1, content: 'hi', author: PUBLIC, createdAt: new Date(0) },
      { id: 2, team: { members: [{ role: 'member', user: PUBLIC }] } },
    ]);
  });

  it("leaves a plain object alone: a user's own row is built on purpose", () => {
    const own = { ...fullUser() };
    expect(trimUsers({ me: own })).toEqual({ me: own });
  });

  it('survives cycles and leaves files and dates untouched', () => {
    const a: Record<string, unknown> = { id: 1 };
    a.self = a;
    expect(() => trimUsers(a)).not.toThrow();
    const file = new StreamableFile(Buffer.from('x'));
    expect(trimUsers(file)).toBe(file);
  });

  const run = async (roles: UserRole[] | undefined, body: unknown) => {
    const reflector = { getAllAndOverride: jest.fn(() => roles) } as unknown as Reflector;
    const ctx = { getHandler: () => null, getClass: () => null, getType: () => 'http' } as unknown as ExecutionContext;
    const next: CallHandler = { handle: () => of(body) };
    const out = await lastValueFrom(new PublicUsersInterceptor(reflector).intercept(ctx, next));
    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(ROLES_KEY, [null, null]);
    return out;
  };

  it('applies to ordinary routes, not to admin-only ones', async () => {
    await expect(run(undefined, { user: fullUser() })).resolves.toEqual({ user: PUBLIC });
    await expect(run([UserRole.ADMIN], { user: fullUser() })).resolves.toEqual({ user: fullUser() });
  });
});
