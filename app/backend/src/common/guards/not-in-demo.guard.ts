import { CanActivate, ForbiddenException, Injectable } from '@nestjs/common';
import { DEMO_DISABLED, isDemoMode } from '../demo-users';

/**
 * Blocks account-changing endpoints (password, email, deletion), file uploads (attachments, avatars) and everything that
 * sends data out (webhooks, channels) on the public demo instance (DEMO_MODE=true). The demo accounts are shared and
 * listed on the login page, so one visitor must not be able to lock the others out until the nightly reset.
 * Admin-only changes need no decorator: StepUpGuard refuses them all on the demo.
 */
@Injectable()
export class NotInDemoGuard implements CanActivate {
  canActivate(): boolean {
    if (isDemoMode()) throw new ForbiddenException(DEMO_DISABLED);
    return true;
  }
}
