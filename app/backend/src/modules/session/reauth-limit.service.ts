import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { LOCKOUT_MINUTES, LoginThrottle, MAX_FAILED_LOGINS } from '../../common/login-throttle';
import type { AuthUser } from '../../common/auth-user';

/** Who is proving again that they are the owner: the signed-in user and the session they do it from. */
export type ReauthWho = Pick<AuthUser, 'userId' | 'sessionId'>;

/**
 * Limits wrong answers wherever a signed-in user re-enters their password or a 2FA code (step-up, changing the
 * email or password, deleting the account, 2FA settings). They are counted per session, from whatever address: a
 * stolen session cannot be used to guess the password by changing addresses, and the owner, signed in elsewhere
 * or signing in again, is not locked out by it. Passwords and codes count separately, so a known password does
 * not reset the count of wrong codes. In memory, like the sign-in counter.
 */
@Injectable()
export class ReauthLimitService {
  private readonly throttle = new LoginThrottle(MAX_FAILED_LOGINS, LOCKOUT_MINUTES * 60 * 1000);

  /** Run `check`; 400 with `refusal` when it says no, 429 (without running it) after too many wrong answers. */
  async confirm(
    who: ReauthWho,
    kind: 'password' | 'code',
    check: () => Promise<boolean>,
    refusal: string,
  ): Promise<void> {
    const key = `${kind}:${who.sessionId ? `session:${who.sessionId}` : `user:${who.userId}`}`;
    if (this.throttle.isLocked(key, undefined)) {
      throw new HttpException('Too many failed attempts, try again later', HttpStatus.TOO_MANY_REQUESTS);
    }
    // Counted before the (slow) check, so requests sent at the same time cannot all slip in under the limit.
    this.throttle.recordFailure(key, undefined);
    if (!(await check())) throw new BadRequestException(refusal);
    this.throttle.clear(key, undefined);
  }
}
