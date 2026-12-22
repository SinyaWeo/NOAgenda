import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthRequest } from '../../common/auth-user';
import { TOKEN_NEEDS_KEY } from '../../common/decorators/token-needs.decorator';
import { scopeForMethod } from '../../common/guards/jwt-auth.guard';
import type { TokenScope } from '../../common/token-scope';
import { TokenChangeLimitService } from './token-change-limit.service';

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
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const user = req.user;
    if (!user?.viaApiToken) return true;
    const marked = this.reflector.getAllAndOverride<TokenScope>(TOKEN_NEEDS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if ((marked ?? scopeForMethod(String(req.method).toUpperCase())) === 'read') return true;
    const left = await this.limits.admit(user);
    if (left !== null) user.apiTokenChangesLeft = left;
    return true;
  }
}
