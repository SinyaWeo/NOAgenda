import { ForbiddenException } from '@nestjs/common';
import { UserIdentityController } from '../oidc.controller';
import type { OidcService } from '../oidc.service';
import type { SessionService } from '../../session/session.service';
import { asMock, authReq } from '../../../common/__tests__/test-utils';

function build(elevatedUntil: Date | null) {
  const oidc = { start: jest.fn(async () => ({ url: 'https://idp.example/auth', flow: 'f' })) };
  const sessions = { elevatedUntil: jest.fn(async () => elevatedUntil) };
  const ctrl = new UserIdentityController(asMock<OidcService>(oidc), asMock<SessionService>(sessions));
  return { ctrl, oidc, sessions };
}

describe('UserIdentityController', () => {
  const req = authReq(7, { sessionId: 3 });

  it('starting a link needs a recent step-up: a linked sign-in outlives a password change', async () => {
    const { ctrl, oidc, sessions } = build(null);
    await expect(ctrl.start('corp', req)).rejects.toMatchObject({ response: { code: 'STEP_UP_REQUIRED' } });
    expect(sessions.elevatedUntil).toHaveBeenCalledWith(3, 7);
    expect(oidc.start).not.toHaveBeenCalled();
  });

  it('an expired step-up does not count', async () => {
    const { ctrl, oidc } = build(new Date(Date.now() - 1000));
    await expect(ctrl.start('corp', req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(oidc.start).not.toHaveBeenCalled();
  });

  it('after a step-up the link starts for this session', async () => {
    const { ctrl, oidc } = build(new Date(Date.now() + 60_000));
    await expect(ctrl.start('corp', req)).resolves.toEqual({ url: 'https://idp.example/auth', flow: 'f' });
    expect(oidc.start).toHaveBeenCalledWith('corp', 'link', { userId: 7, sessionId: 3 });
  });
});
