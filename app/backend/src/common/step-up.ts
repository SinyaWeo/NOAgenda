import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from './auth-user';
import type { SessionService } from '../modules/session/session.service';

/** The error the frontend recognises to ask for the password (or 2FA code) and retry. */
export const STEP_UP_REQUIRED = { code: 'STEP_UP_REQUIRED', message: 'Step-up required' };

/** The other proof is needed: the frontend then asks for `proof` instead. */
export const STEP_UP_PROOF = {
  code: { code: 'STEP_UP_PROOF', message: 'Two-factor authentication is on: enter a code from your authenticator app' },
  password: { code: 'STEP_UP_PROOF', message: 'Two-factor authentication is off: enter your password' },
};

/**
 * 403 STEP_UP_REQUIRED unless this is a signed-in session (never an API token) whose user re-entered their
 * password or 2FA code recently (`POST /user/step-up`). Used by StepUpGuard for admin changes, and by routes that
 * need the same proof without being admin-only (the admin's powers over teams, linking a sign-in method).
 */
export async function assertSteppedUp(
  sessions: Pick<SessionService, 'elevatedUntil'>,
  user: Pick<AuthUser, 'userId' | 'sessionId'>,
): Promise<void> {
  const until = user.sessionId ? await sessions.elevatedUntil(user.sessionId, user.userId) : null;
  if (!until || until.getTime() <= Date.now()) throw new ForbiddenException(STEP_UP_REQUIRED);
}
