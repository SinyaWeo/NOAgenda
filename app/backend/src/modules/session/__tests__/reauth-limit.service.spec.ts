import { BadRequestException } from '@nestjs/common';
import { MAX_FAILED_LOGINS } from '../../../common/login-throttle';
import { ReauthLimitService } from '../reauth-limit.service';

const WHO = { userId: 7, sessionId: 55 };
const right = async () => true;
const wrong = async () => false;

describe('ReauthLimitService', () => {
  it('refuses a wrong answer with 400 and blocks the session after too many, without checking any more', async () => {
    const limit = new ReauthLimitService();
    for (let i = 0; i < MAX_FAILED_LOGINS; i++)
      await expect(limit.confirm(WHO, 'password', wrong, 'Incorrect password')).rejects.toThrow(BadRequestException);
    const check = jest.fn(right);
    await expect(limit.confirm(WHO, 'password', check, 'x')).rejects.toMatchObject({ status: 429 });
    expect(check).not.toHaveBeenCalled();
    await expect(limit.confirm({ ...WHO, sessionId: 56 }, 'password', right, 'x')).resolves.toBeUndefined();
  });

  it('a right answer starts the count again, but only for its own kind', async () => {
    const limit = new ReauthLimitService();
    for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) {
      await expect(limit.confirm(WHO, 'password', wrong, 'x')).rejects.toThrow();
      await expect(limit.confirm(WHO, 'code', wrong, 'x')).rejects.toThrow();
    }
    await limit.confirm(WHO, 'password', right, 'x');
    await expect(limit.confirm(WHO, 'password', wrong, 'x')).rejects.toMatchObject({ status: 400 });
    await limit.confirm(WHO, 'password', right, 'x');
    await expect(limit.confirm(WHO, 'code', wrong, 'x')).rejects.toMatchObject({ status: 400 });
    await expect(limit.confirm(WHO, 'code', right, 'x')).rejects.toMatchObject({ status: 429 });
  });

  it('answers sent at the same time do not slip in under the limit', async () => {
    const limit = new ReauthLimitService();
    const check = jest.fn(wrong);
    await Promise.allSettled(Array.from({ length: 50 }, () => limit.confirm(WHO, 'password', check, 'x')));
    expect(check).toHaveBeenCalledTimes(MAX_FAILED_LOGINS);
  });
});
