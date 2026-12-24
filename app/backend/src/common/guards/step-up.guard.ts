import { CanActivate, ForbiddenException, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AuthUser } from '../auth-user';
import { UserRole } from '../../modules/user/user-role.enum';
import { SessionService } from '../../modules/session/session.service';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { SAFE_METHODS } from './jwt-auth.guard';
import { assertSteppedUp } from '../step-up';
import { DEMO_DISABLED, isDemoMode } from '../demo-users';

/**
 * Every admin-only route that changes something (any method but GET/HEAD/OPTIONS on a route marked
 * `@Roles(ADMIN)`) needs a recent step-up: the admin re-entered their password in this session within
 * ADMIN_STEP_UP_MINUTES (`POST /user/step-up`). Reading stays free. Global, so a new admin endpoint is
 * covered without remembering a decorator. Non-admins pass through here and are refused by RolesGuard.
 *
 * On the public demo these routes are switched off altogether: the admin's password is on the login page, and one
 * visitor must not lock out, rename or reconfigure the instance for the others.
 */
@Injectable()
export class StepUpGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const roles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [context.getHandler(), context.getClass()]);
    if (!roles?.includes(UserRole.ADMIN)) return true;
    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    if (SAFE_METHODS.has(String(req.method).toUpperCase())) return true;
    const user = req.user;
    if (!user || user.role !== UserRole.ADMIN) return true; // RolesGuard answers
    if (isDemoMode()) throw new ForbiddenException(DEMO_DISABLED);
    await assertSteppedUp(this.sessions, user);
    return true;
  }
}
