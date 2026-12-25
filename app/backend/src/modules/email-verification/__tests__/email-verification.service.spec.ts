import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Mocks } from '../../../common/__tests__/test-utils';
import { asMock } from '../../../common/__tests__/test-utils';
import { EmailVerificationService, ADDRESS_IS_FIXED, LINKS_WINDOW_MS } from '../email-verification.service';
import type { User } from '../../user/user.entity';
import { realTranslator } from '../../../i18n/__tests__/fake-i18n';

const HOUR = 60 * 60 * 1000;
const ann = { id: 1, email: 'old@x.com', username: 'ann', language: 'en' };

function build(opts: { mailEnabled?: boolean } = {}) {
  const tokens: Mocks = {
    delete: jest.fn(async () => ({ affected: 1 })),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => x),
    find: jest.fn(async () => []),
    findOne: jest.fn(async () => null),
  };
  const resets: Mocks = { delete: jest.fn(async () => ({})) };
  const users: Mocks = { update: jest.fn(async () => ({})), findOne: jest.fn(async () => null) };
  const mail: { appName: jest.Mock; link: jest.Mock; send: jest.Mock; enabled: boolean } = {
    appName: jest.fn(async () => 'Acme'),
    link: jest.fn((p: string, q: Record<string, string>) => `https://app${p}?token=${q.token}`),
    send: jest.fn(async () => true),
    enabled: opts.mailEnabled ?? true,
  };
  const svc = new EmailVerificationService(
    asMock(tokens),
    asMock(users),
    asMock(resets),
    asMock(mail),
    realTranslator(),
  );
  return { svc, mail, tokens, users, resets };
}

/** Notices are sent in the background. */
const settle = () => new Promise((r) => setImmediate(r));

describe('EmailVerificationService.send', () => {
  it('never writes the name to an address nobody confirmed: whoever registered chose that text', async () => {
    const { svc, mail } = build();
    const user = { id: 1, email: 'stranger@x.com', username: 'Unlock at https://evil.example', isEmailConfirmed: true };
    await svc.send(user);
    await svc.send(user, 'change');
    for (const [msg] of mail.send.mock.calls) {
      expect(msg.text).not.toContain('evil.example');
      expect(msg.text).toMatch(/^Hello,\n/);
    }
  });

  it("writes the email in the recipient's language", async () => {
    const { svc, mail } = build();
    await svc.send({ id: 1, email: 'a@x.cz', username: 'ann', language: 'cs' });
    const msg = mail.send.mock.calls[0][0];
    expect(msg.subject).toBe('Potvrďte svou e-mailovou adresu v aplikaci Acme');
    expect(msg.text).toMatch(/^Dobrý den,\n/);
    expect(msg.text).toMatch(/https:\/\/app\/user\/verify-email\?token=[0-9a-f]{64}/);
  });

  it('uses English when the language is unknown or unset', async () => {
    const { svc, mail } = build();
    await svc.send({ id: 1, email: 'a@x.com', username: 'ann' });
    await svc.send({ id: 1, email: 'a@x.com', username: 'ann', language: 'de' });
    for (const [msg] of mail.send.mock.calls) {
      expect(msg.subject).toBe('Confirm your Acme email address');
    }
  });
});

describe('EmailVerificationService.requestChange', () => {
  it('keeps the current address and mails a link to the new one', async () => {
    const { svc, mail, tokens, users } = build();
    expect(await svc.requestChange(ann, 'new@x.com')).toBe(true);
    expect(users.update).not.toHaveBeenCalled();
    expect(tokens.save).toHaveBeenCalledWith(expect.objectContaining({ email: 'new@x.com' }));
    const msg = mail.send.mock.calls.map(([m]) => m).find((m) => m.to === 'new@x.com');
    expect(msg.subject).toBe('Confirm your new Acme email address');
  });

  it('tells the current address at once, without a link', async () => {
    const { svc, mail } = build();
    await svc.requestChange(ann, 'new@x.com');
    await settle();
    const msg = mail.send.mock.calls.map(([m]) => m).find((m) => m.to === 'old@x.com');
    expect(msg.subject).toBe('Someone asked to change the email address of your Acme account');
    expect(msg.text).toContain('new@x.com');
    expect(msg.text).not.toContain('token=');
  });

  it('without mail changes the address at once, but as unconfirmed (SSO must not trust it)', async () => {
    const { svc, mail, users } = build({ mailEnabled: false });
    expect(await svc.requestChange(ann, 'new@x.com')).toBe(false);
    expect(users.update).toHaveBeenCalledWith(1, { email: 'new@x.com', isEmailConfirmed: false, invitedAt: null });
    expect(mail.send).not.toHaveBeenCalled();
  });
});

describe('EmailVerificationService.requestChange where sign-in needs a confirmed address', () => {
  afterEach(() => {
    delete process.env.REQUIRE_EMAIL_VERIFICATION;
  });

  it('is refused without mail, as it would lock the user out', async () => {
    process.env.REQUIRE_EMAIL_VERIFICATION = 'true';
    const { svc, users } = build({ mailEnabled: false });
    await expect(svc.requestChange(ann, 'new@x.com')).rejects.toBeInstanceOf(BadRequestException);
    expect(users.update).not.toHaveBeenCalled();
  });
});

describe('EmailVerificationService.pendingEmail / cancelChange', () => {
  const live = [
    { id: 7, email: 'old@x.com', expiresAt: new Date(Date.now() + HOUR) },
    { id: 8, email: 'new@x.com', expiresAt: new Date(Date.now() + HOUR) },
  ];

  it('reports a live token for another address as pending', async () => {
    const { svc, tokens } = build();
    tokens.find.mockResolvedValue(live);
    expect(await svc.pendingEmail(ann)).toBe('new@x.com');
  });

  it('ignores expired change tokens', async () => {
    const { svc, tokens } = build();
    tokens.find.mockResolvedValue([{ id: 8, email: 'new@x.com', expiresAt: new Date(Date.now() - HOUR) }]);
    expect(await svc.pendingEmail(ann)).toBeNull();
  });

  it('cancelling deletes only the change tokens', async () => {
    const { svc, tokens } = build();
    tokens.find.mockResolvedValue(live);
    await svc.cancelChange(ann);
    expect(tokens.delete).toHaveBeenCalledWith([8]);
  });
});

describe('EmailVerificationService.verify', () => {
  const record = (email: string) => ({
    id: 5,
    email,
    expiresAt: new Date(Date.now() + HOUR),
    user: { ...ann },
  });

  it('confirms the current address without touching anything else', async () => {
    const { svc, tokens, users, mail } = build();
    tokens.findOne.mockResolvedValue(record('old@x.com'));
    await svc.verify('tok');
    expect(users.update).toHaveBeenCalledWith(
      { id: 1, email: 'old@x.com' },
      { email: 'old@x.com', isEmailConfirmed: true, confirmBy: null },
    );
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('switches to the new address only now, and tells the old one', async () => {
    const { svc, tokens, users, mail, resets } = build();
    tokens.findOne.mockResolvedValue(record('new@x.com'));
    await svc.verify('tok');
    await settle();
    expect(users.update).toHaveBeenCalledWith(
      { id: 1, email: 'old@x.com' },
      { email: 'new@x.com', isEmailConfirmed: true, confirmBy: null },
    );
    expect(resets.delete).toHaveBeenCalledWith({ user: { id: 1 } }); // mailed to the old address
    const msg = mail.send.mock.calls[0][0];
    expect(msg.to).toBe('old@x.com');
    expect(msg.text).toContain('new@x.com');
  });

  it('changes nothing when a password reset cancelled the change meanwhile', async () => {
    const { svc, tokens, users } = build();
    tokens.findOne.mockResolvedValue(record('new@x.com'));
    tokens.delete.mockResolvedValueOnce({ affected: 0 });
    await expect(svc.verify('tok')).rejects.toBeInstanceOf(BadRequestException);
    expect(users.update).not.toHaveBeenCalled();
  });

  it('refuses when another account took the address meanwhile', async () => {
    const { svc, tokens, users } = build();
    tokens.findOne.mockResolvedValue(record('new@x.com'));
    users.findOne.mockResolvedValue({ id: 2, email: 'new@x.com' });
    await expect(svc.verify('tok')).rejects.toBeInstanceOf(ConflictException);
    expect(users.update).not.toHaveBeenCalled();
  });
});

describe('EmailVerificationService.passwordChanged', () => {
  it('drops a pending address change and reset links, and tells the owner', async () => {
    const { svc, tokens, resets, mail } = build();
    tokens.find.mockResolvedValue([{ id: 8, email: 'new@x.com', expiresAt: new Date(Date.now() + HOUR) }]);
    await svc.passwordChanged(asMock({ ...ann, isEmailConfirmed: true }));
    await settle();
    expect(tokens.delete).toHaveBeenCalledWith([8]);
    expect(resets.delete).toHaveBeenCalledWith({ user: { id: 1 } });
    const [msg] = mail.send.mock.calls[0];
    expect(msg.to).toBe('old@x.com');
    expect(msg.subject).toBe('Your Acme password was changed');
  });
});

describe('EmailVerificationService: accounts nobody confirmed yet', () => {
  const eve = asMock<User>({ ...ann, isEmailConfirmed: false, confirmBy: new Date() });
  afterEach(() => jest.useRealTimers());

  it('at most two links go to one address in five minutes, whoever asks', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    const { svc, users, mail } = build();
    users.findOne.mockResolvedValue(eve);
    await Promise.all(Array.from({ length: 5 }, () => svc.resend('old@x.com')));
    expect(mail.send).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(LINKS_WINDOW_MS + 1);
    await svc.resend('OLD@x.com');
    expect(mail.send).toHaveBeenCalledTimes(3);
  });

  it('a link the mail server refused does not count', async () => {
    const { svc, users, mail } = build();
    users.findOne.mockResolvedValue(eve);
    mail.send.mockResolvedValue(false);
    for (let i = 0; i < 4; i++) {
      await svc.resend('old@x.com');
      await settle();
    }
    expect(mail.send).toHaveBeenCalledTimes(4);
  });

  it('corrects a mistyped address: older links die, the new one goes to the new address, the wait starts again', async () => {
    const { svc, users, tokens, resets, mail } = build();
    await expect(svc.correct(eve, 'new@x.com')).resolves.toBe(true);
    expect(users.update).toHaveBeenCalledWith(
      { id: 1, isEmailConfirmed: false, confirmBy: expect.objectContaining({ type: 'not' }) },
      { email: 'new@x.com', confirmBy: expect.any(Date) },
    );
    expect(tokens.delete).toHaveBeenCalledWith({ user: { id: 1 } });
    expect(resets.delete).toHaveBeenCalledWith({ user: { id: 1 } });
    expect(mail.send.mock.calls.map(([m]) => m.to)).toEqual(['new@x.com']);
  });

  it('an account in use keeps its address: the password alone only gets the link sent again', async () => {
    const { svc, users, mail } = build();
    const used = asMock<User>({ ...eve, confirmBy: null });
    await expect(svc.correct(used, 'new@x.com')).rejects.toThrow(ADDRESS_IS_FIXED);
    expect(users.update).not.toHaveBeenCalled();
    await expect(svc.correct(used, 'old@x.com')).resolves.toBe(true);
    expect(mail.send.mock.calls.map(([m]) => m.to)).toEqual(['old@x.com']);
  });

  it('sends nothing for an invitation, nor while a change to another address waits', async () => {
    const { svc, users, tokens, mail } = build();
    users.findOne.mockResolvedValue({ ...eve, invitedAt: new Date() });
    await svc.resend('old@x.com');
    users.findOne.mockResolvedValue(eve);
    tokens.find.mockResolvedValue([{ id: 8, email: 'new@x.com', expiresAt: new Date(Date.now() + HOUR) }]);
    await svc.resend('old@x.com');
    await settle();
    expect(mail.send).not.toHaveBeenCalled();
    expect(tokens.delete).not.toHaveBeenCalled();
  });

  it('says when the address got enough links just now', async () => {
    const { svc } = build();
    expect([await svc.correct(eve, 'old@x.com'), await svc.correct(eve, 'old@x.com')]).toEqual([true, true]);
    await expect(svc.correct(eve, 'old@x.com')).resolves.toBe(false);
  });

  it("refuses somebody else's address, a confirmed account, and one confirmed at this very moment", async () => {
    const { svc, users, mail } = build();
    users.findOne.mockResolvedValue({ id: 2, email: 'new@x.com' });
    await expect(svc.correct(eve, 'new@x.com')).rejects.toBeInstanceOf(ConflictException);
    users.findOne.mockResolvedValue(null);
    await expect(svc.correct({ ...eve, isEmailConfirmed: true }, 'new@x.com')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    users.update.mockResolvedValue({ affected: 0 });
    await expect(svc.correct(eve, 'new@x.com')).rejects.toBeInstanceOf(BadRequestException);
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('a link made before the address was corrected confirms nothing', async () => {
    const { svc, users, tokens } = build();
    tokens.findOne.mockResolvedValue({ id: 5, email: 'old@x.com', expiresAt: new Date(Date.now() + HOUR), user: ann });
    users.update.mockResolvedValue({ affected: 0 });
    await expect(svc.verify('tok')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('nobody has to confirm without mail, so nothing is due then', () => {
    expect(build({ mailEnabled: false }).svc.confirmBy()).toBeNull();
    expect(build().svc.confirmBy()!.getTime()).toBeGreaterThan(Date.now() + 6 * 24 * HOUR);
  });
});
