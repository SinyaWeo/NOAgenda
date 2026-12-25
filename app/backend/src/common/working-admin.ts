import { confirmationRequired } from './confirmation';

/**
 * SQL condition: this row of `users` is an administrator who can sign in. The one meaning of "an administrator remains"
 * for deleting an account, demoting, locking and single-user mode. Not one who is locked, was invited and never came, or
 * has an unconfirmed address where confirming is required.
 */
export function workingAdminSql(u: string): string {
  const arrived = confirmationRequired()
    ? `${u}.isEmailConfirmed = 1`
    : `NOT (${u}.invitedAt IS NOT NULL AND ${u}.isEmailConfirmed = 0)`;
  return `(${u}.role = 'admin' AND ${u}.isLocked = 0 AND ${arrived})`;
}
