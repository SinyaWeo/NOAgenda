import type { DataSource } from 'typeorm';
import { frontendLink } from '../common/frontend-link';
import { randomToken, sha256 } from '../common/tokens';

export const INVITE_HOURS = 72;

/** A one-time link where the user chooses a password: 1 hour, or 72 for a new account (`invite`). Older ones stop working. */
export async function passwordLink(ds: DataSource, userId: number, { invite = false } = {}): Promise<string> {
  const token = randomToken(32);
  await ds.query('DELETE FROM password_reset_tokens WHERE userId = ?', [userId]);
  await ds.query('INSERT INTO password_reset_tokens (token, userId, expiresAt) VALUES (?, ?, ?)', [
    sha256(token),
    userId,
    new Date(Date.now() + (invite ? INVITE_HOURS : 1) * 60 * 60 * 1000),
  ]);
  return frontendLink('/user/password-reset', { token, ...(invite ? { invite: '1' } : {}) });
}
