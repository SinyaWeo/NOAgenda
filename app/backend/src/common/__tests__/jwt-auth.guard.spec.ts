import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { LIMITED_TOKENS_KEY } from '../decorators/limited-tokens.decorator';
import { TOKEN_NEEDS_KEY } from '../decorators/token-needs.decorator';
import { TOKEN_LIMITED, TOKEN_NO_COMMENTS, type TokenArea, type TokenLimit } from '../token-limit';
import {
  TOKEN_NO_ARCHIVING,
  TOKEN_NO_CHANGES,
  TOKEN_NO_DELETING,
  TOKEN_READ_ONLY,
  type TokenScope,
} from '../token-scope';
import { UserRole } from '../../modules/user/user-role.enum';
import type { AuthUser } from '../auth-user';
import { asMock } from './test-utils';

const guard = new JwtAuthGuard(new Reflector());
const ctx = (method: string, roles?: UserRole[]) => {
  class C {}
  const handler = function h() {};
  if (roles) Reflect.defineMetadata('roles', roles, handler);
  return asMock<ExecutionContext>({
    getHandler: () => handler,
    getClass: () => C,
    switchToHttp: () => ({ getRequest: () => ({ method }) }),
  });
};
const token = (scope: TokenScope): AuthUser => ({
  userId: 1,
  username: 'ann',
  role: UserRole.USER,
  viaApiToken: true,
  apiTokenScope: scope,
});

describe('JwtAuthGuard.handleRequest', () => {
  it('rejects a missing user', () => {
    expect(() => guard.handleRequest(null, false, null, ctx('GET'))).toThrow(UnauthorizedException);
  });
  it('lets an interactive session do anything', () => {
    const u: AuthUser = { userId: 1, username: 'ann', role: UserRole.ADMIN };
    expect(guard.handleRequest(null, u, null, ctx('DELETE', [UserRole.ADMIN]))).toBe(u);
  });
  it('a read-only token may read but never change anything', () => {
    for (const m of ['GET', 'HEAD', 'OPTIONS'])
      expect(() => guard.handleRequest(null, token('read'), null, ctx(m))).not.toThrow();
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE'])
      expect(() => guard.handleRequest(null, token('read'), null, ctx(m))).toThrow(ForbiddenException);
  });
  it('without a mark, changing needs write and DELETE needs delete', () => {
    for (const m of ['GET', 'POST', 'PUT', 'PATCH'])
      expect(() => guard.handleRequest(null, token('write'), null, ctx(m))).not.toThrow();
    expect(() => guard.handleRequest(null, token('write'), null, ctx('DELETE'))).toThrow(TOKEN_NO_DELETING);
    expect(() => guard.handleRequest(null, token('delete'), null, ctx('DELETE'))).not.toThrow();
    expect(() => guard.handleRequest(null, token('add'), null, ctx('POST'))).toThrow(TOKEN_NO_CHANGES);
    expect(() => guard.handleRequest(null, token('read'), null, ctx('DELETE'))).toThrow(TOKEN_READ_ONLY);
  });
  it.each<[TokenScope, TokenScope[], TokenScope[]]>([
    ['read', [], ['read', 'add', 'write', 'archive', 'delete']],
    ['add', ['read'], ['add', 'write', 'archive', 'delete']],
    ['write', ['read', 'add'], ['write', 'archive', 'delete']],
    ['archive', ['read', 'add', 'write'], ['archive', 'delete']],
    ['delete', ['read', 'add', 'write', 'archive'], ['delete']],
  ])('a route marked @TokenNeeds(%s) refuses %j and takes %j, whatever its method', (needed, refused, taken) => {
    for (const m of ['POST', 'DELETE']) {
      const marked = ctx(m);
      Reflect.defineMetadata(TOKEN_NEEDS_KEY, needed, marked.getHandler());
      for (const s of refused)
        expect(() => guard.handleRequest(null, token(s), null, marked)).toThrow(ForbiddenException);
      for (const s of taken) expect(() => guard.handleRequest(null, token(s), null, marked)).not.toThrow();
    }
  });
  it('says whether it was archiving or deleting that was refused', () => {
    const archive = ctx('PATCH');
    Reflect.defineMetadata(TOKEN_NEEDS_KEY, 'archive', archive.getHandler());
    expect(() => guard.handleRequest(null, token('write'), null, archive)).toThrow(TOKEN_NO_ARCHIVING);
    expect(() => guard.handleRequest(null, token('archive'), null, ctx('DELETE'))).toThrow(TOKEN_NO_DELETING);
  });
  it('a token with an unknown scope is treated as read-only', () => {
    expect(() => guard.handleRequest(null, { ...token('write'), apiTokenScope: 'admin' }, null, ctx('POST'))).toThrow(
      ForbiddenException,
    );
  });
  it('no token can reach an admin route, even one of an admin with every permission', () => {
    const t = { ...token('delete'), role: UserRole.ADMIN };
    expect(() => guard.handleRequest(null, t, null, ctx('GET', [UserRole.ADMIN]))).toThrow(/interactive login/);
  });

  describe('a token limited to chosen projects', () => {
    const limited = (limit: Partial<TokenLimit>): AuthUser => ({
      ...token('read'),
      apiTokenLimit: { projects: new Map(), personal: null, ideas: null, ...limit },
    });
    const on = (method: string, area?: TokenArea) => {
      const c = ctx(method);
      if (area) Reflect.defineMetadata(LIMITED_TOKENS_KEY, area, c.getHandler());
      return c;
    };
    const writes = limited({ projects: new Map([[1, { scope: 'write', comment: false }]]) });

    it('gets nowhere without @LimitedTokens()', () => {
      expect(() => guard.handleRequest(null, writes, null, on('GET'))).toThrow(TOKEN_LIMITED);
    });

    it('passes when some project allows it, and leaves what the route needs for the check of the very project', () => {
      const user = { ...writes };
      guard.handleRequest(null, user, null, on('PUT', 'nodes'));
      expect(user.apiTokenNeed).toBe('write');
      expect(() => guard.handleRequest(null, { ...writes }, null, on('DELETE', 'nodes'))).toThrow(TOKEN_NO_DELETING);
      expect(() => guard.handleRequest(null, { ...writes }, null, on('GET', 'ideas'))).toThrow(TOKEN_LIMITED);
      expect(() => guard.handleRequest(null, limited({}), null, on('GET', 'nodes'))).toThrow(TOKEN_LIMITED);
    });

    it('comments only where it is allowed to, whatever its scope', () => {
      const reader = limited({ personal: { scope: 'read', comment: true } });
      guard.handleRequest(null, reader, null, on('POST', 'comments'));
      expect(reader.apiTokenNeed).toBe('comment');
      expect(() => guard.handleRequest(null, { ...writes }, null, on('POST', 'comments'))).toThrow(TOKEN_NO_COMMENTS);
    });
  });
});
