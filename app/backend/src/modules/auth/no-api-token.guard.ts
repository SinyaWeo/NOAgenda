import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

/** The refusal an API token gets on a route that needs an interactive login. */
export const INTERACTIVE_ONLY = 'This action requires an interactive login, not an API token';

/**
 * Blocks requests authenticated with an API token. Use on account-security
 * endpoints (password, email, sessions, tokens, deletion) that must require an
 * interactive login, and on routes that open a channel outliving the token
 * (webhooks, sharing grants, notification plugins).
 */
@Injectable()
export class NoApiTokenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest();
    if (user?.viaApiToken) {
      throw new ForbiddenException(INTERACTIVE_ONLY);
    }
    return true;
  }
}
