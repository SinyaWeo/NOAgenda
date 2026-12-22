import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthRequest } from '../../common/auth-user';

/** The opposite of NoApiTokenGuard: routes about the API token making the request. */
@Injectable()
export class OnlyApiTokenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest<AuthRequest>();
    if (!user?.viaApiToken || user.apiTokenId === undefined) {
      throw new ForbiddenException('Only for API tokens: signed in, use GET /approvals');
    }
    return true;
  }
}
