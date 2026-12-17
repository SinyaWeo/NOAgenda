import { ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../auth-user';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { LIMITED_TOKENS_KEY } from '../decorators/limited-tokens.decorator';
import { TOKEN_NEEDS_KEY } from '../decorators/token-needs.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { UserRole } from '../../modules/user/user-role.enum';
import { areaAllows, strongestScope, TOKEN_LIMITED, TOKEN_NO_COMMENTS, type TokenArea } from '../token-limit';
import { scopeCovers, scopeRefusal, type TokenScope } from '../token-scope';

/** Methods that only read. */
export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The scope a token needs for a route without @TokenNeeds(). */
export function scopeForMethod(method: string): TokenScope {
  if (SAFE_METHODS.has(method)) return 'read';
  return method === 'DELETE' ? 'delete' : 'write';
}

/**
 * Global guard: every route needs a valid session JWT or API token unless it is marked
 * @Public(). It also applies the API-token rules in one place:
 *  - the token's scope must cover what the route needs: @TokenNeeds(), or else what its method implies;
 *  - a token limited to chosen projects only gets to routes marked @LimitedTokens(), and what the route needs is
 *    kept on the user for NodeAccessService, which checks it for the very project;
 *  - no token, whatever its scope, may reach an admin-only route.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    return super.canActivate(context);
  }

  handleRequest<TUser = AuthUser>(
    err: unknown,
    user: AuthUser | false | null,
    _info: unknown,
    context: ExecutionContext,
  ): TUser {
    if (err || !user) throw err || new UnauthorizedException();
    if (user.viaApiToken) {
      const req = context.switchToHttp().getRequest<Request>();
      const marked = this.reflector.getAllAndOverride<TokenScope>(TOKEN_NEEDS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      const needed = marked ?? scopeForMethod(String(req.method).toUpperCase());
      if (user.apiTokenLimit) this.checkLimited(user, needed, context);
      else if (!scopeCovers(user.apiTokenScope, needed)) {
        throw new ForbiddenException(scopeRefusal(user.apiTokenScope, needed));
      }
      const roles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [context.getHandler(), context.getClass()]);
      if (roles?.includes(UserRole.ADMIN)) {
        throw new ForbiddenException('Admin actions require an interactive login, not an API token');
      }
    }
    return user as TUser;
  }

  private checkLimited(user: AuthUser, needed: TokenScope, context: ExecutionContext): void {
    const limit = user.apiTokenLimit!;
    const area = this.reflector.getAllAndOverride<TokenArea>(LIMITED_TOKENS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!area) throw new ForbiddenException(TOKEN_LIMITED);
    if (!areaAllows(limit, area, needed)) {
      if (area === 'comments') throw new ForbiddenException(TOKEN_NO_COMMENTS);
      const strongest = strongestScope(limit, area);
      throw new ForbiddenException(strongest === null ? TOKEN_LIMITED : scopeRefusal(strongest, needed));
    }
    user.apiTokenNeed = area === 'comments' ? 'comment' : needed;
  }
}
