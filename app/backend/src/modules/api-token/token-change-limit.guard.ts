import { CallHandler, CanActivate, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, lastValueFrom, type Observable } from 'rxjs';
import type { AuthRequest, AuthUser } from '../../common/auth-user';
import { TOKEN_NEEDS_KEY } from '../../common/decorators/token-needs.decorator';
import { scopeForMethod } from '../../common/guards/jwt-auth.guard';
import type { TokenScope } from '../../common/token-scope';
import { TokenChangeLimitService } from './token-change-limit.service';

/** The API token's user if this request may change something with a token; null for reading, sessions, public routes. */
function changingToken(context: ExecutionContext, reflector: Reflector): AuthUser | null {
  const req = context.switchToHttp().getRequest<AuthRequest>();
  if (!req.user?.viaApiToken) return null;
  const marked = reflector.getAllAndOverride<TokenScope>(TOKEN_NEEDS_KEY, [context.getHandler(), context.getClass()]);
  return (marked ?? scopeForMethod(String(req.method).toUpperCase())) === 'read' ? null : req.user;
}

/**
 * Global, after JwtAuthGuard: an API token's request that may change something passes only while the token is under
 * its change limit (TokenChangeLimitService). Reading, sessions and public routes are not affected. What the token
 * has left is kept on the user for routes that change many items at once (`assertTokenChangeRoom`).
 */
@Injectable()
export class TokenChangeLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limits: TokenChangeLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = changingToken(context, this.reflector);
    if (!user) return true;
    const left = await this.limits.admit(user);
    if (left !== null) user.apiTokenChangesLeft = left;
    return true;
  }
}

/**
 * Global: carries out the changing requests of one API token one after another (`TokenChangeLimitService.inTurn`).
 * An interceptor, not part of the guard, because only here is it known when the request has really been handled,
 * whether or not the client is still there.
 */
@Injectable()
export class TokenChangeTurnInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly limits: TokenChangeLimitService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const user = changingToken(context, this.reflector);
    if (!user) return next.handle();
    return from(this.limits.inTurn(user, () => lastValueFrom(next.handle(), { defaultValue: undefined })));
  }
}
