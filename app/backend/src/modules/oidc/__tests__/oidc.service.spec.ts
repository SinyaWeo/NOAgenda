import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { domainAllowed, normalizeDomains, normalizeScopes, OidcService, SSO_NOT_LINKED } from '../oidc.service';
import type { OidcProvider } from '../oidc-provider.entity';
import type { UserIdentity } from '../user-identity.entity';
import type { OidcClaims, OidcClient } from '../oidc-client';
import { FLOW_TTL_MS, openFlow, sealFlow } from '../oidc-flow';
import type { UserService } from '../../user/user.service';
import type { PluginService } from '../../plugin/plugin.service';
import type { MailService } from '../../mail/mail.service';
import type { Translator } from '../../../i18n/translator.service';
import { asMock } from '../../../common/__tests__/test-utils';

const PROVIDER = {
  id: 1,
  slug: 'google',
  name: 'Google',
  issuer: 'https://accounts.google.com',
  clientId: 'cid',
  clientSecret: 'shh',
  scopes: 'openid email profile',
  linkByEmail: true,
  allowedDomains: null as string | null,
  enabled: true,
  sortOrder: 0,
  updatedAt: new Date('2026-11-01T00:00:00Z'),
};
const ALICE = { id: 7, username: 'alice', email: 'alice@example.com', language: 'en', isEmailConfirmed: true };

interface Opts {
  pluginOn?: boolean;
  provider?: Partial<typeof PROVIDER> | null;
  identities?: Partial<UserIdentity>[];
  userByEmail?: object | null;
  claims?: Partial<OidcClaims>;
}

function build(opts: Opts = {}) {
  const provider = opts.provider === null ? null : { ...PROVIDER, ...opts.provider };
  const identities = [...(opts.identities ?? [])];
  const providerRepo = {
    find: jest.fn(async () => (provider ? [provider] : [])),
    findBy: jest.fn(async () => (provider ? [provider] : [])),
    findOneBy: jest.fn(async (w: { slug?: string; id?: number }) =>
      provider && (w.slug === undefined || w.slug === provider.slug) && (w.id === undefined || w.id === provider.id)
        ? { ...provider }
        : null,
    ),
    create: jest.fn((x: object) => x),
    save: jest.fn(async (x: object) => ({ id: 5, ...x })),
    delete: jest.fn(async () => ({ affected: 1 })),
  };
  const match = (w: Partial<UserIdentity>) => (i: Partial<UserIdentity>) =>
    Object.entries(w).every(([k, v]) => i[k as keyof UserIdentity] === v);
  const identityRepo = {
    findOneBy: jest.fn(async (w: Partial<UserIdentity>) => identities.find(match(w)) ?? null),
    existsBy: jest.fn(async (w: Partial<UserIdentity>) => identities.some(match(w))),
    find: jest.fn(async () => identities),
    findBy: jest.fn(async (w: Partial<UserIdentity>) => identities.filter(match(w))),
    create: jest.fn((x: object) => x),
    save: jest.fn(async (x: Partial<UserIdentity>) => {
      const saved = { id: 40 + identities.length, createdAt: new Date(), ...x };
      identities.push(saved);
      return saved;
    }),
    update: jest.fn(async () => ({})),
    delete: jest.fn(async (w: Partial<UserIdentity>) => ({ affected: identities.some(match(w)) ? 1 : 0 })),
  };
  const users = {
    findById: jest.fn(async (id: number) => (id === ALICE.id ? { ...ALICE } : null)),
    findByEmail: jest.fn(async () => (opts.userByEmail === undefined ? { ...ALICE } : opts.userByEmail)),
    update: jest.fn(async () => null),
  };
  const plugins = { enabledKeys: jest.fn(async () => (opts.pluginOn === false ? [] : ['sso'])) };
  const mail = {
    link: (p: string) => `https://noa.example${p}`,
    appName: jest.fn(async () => 'NOAgenda'),
    send: jest.fn(async () => true),
  };
  const translator = { t: jest.fn((_l: string, key: string) => key) };
  const claims: OidcClaims = { subject: 'g-123', email: 'alice@example.com', emailVerified: true, ...opts.claims };
  const client = {
    authorizationRequest: jest.fn(async () => ({ url: 'https://idp/auth', state: 's', nonce: 'n', verifier: 'v' })),
    exchange: jest.fn(async () => claims),
    check: jest.fn(async () => undefined),
  };
  const svc = new OidcService(
    asMock<Repository<OidcProvider>>(providerRepo),
    asMock<Repository<UserIdentity>>(identityRepo),
    asMock<UserService>(users),
    asMock<PluginService>(plugins),
    asMock<MailService>(mail),
    asMock<Translator>(translator),
    asMock<OidcClient>(client),
  );
  return { svc, providerRepo, identityRepo, users, client, mail, translator, identities };
}

/** A flow as `start` would have sealed it. */
function flow(purpose: 'login' | 'link' = 'login', extra: object = {}): string {
  return sealFlow({ providerId: 1, purpose, state: 's', nonce: 'n', verifier: 'v', ...extra }).token;
}

describe('OidcService', () => {
  describe('start', () => {
    it('returns the IdP URL and a sealed flow carrying state, nonce and verifier', async () => {
      const { svc, client } = build();
      const { url, flow: token } = await svc.start('google', 'login');
      expect(url).toBe('https://idp/auth');
      expect(client.authorizationRequest).toHaveBeenCalledWith(
        expect.objectContaining({ id: 1, clientSecret: 'shh' }),
        'https://noa.example/user/login/sso',
        'openid email profile',
      );
      expect(openFlow(token)).toMatchObject({ providerId: 1, purpose: 'login', state: 's', nonce: 'n', verifier: 'v' });
    });

    it('knows no providers while the plugin is off', async () => {
      const { svc } = build({ pluginOn: false });
      await expect(svc.start('google', 'login')).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.publicProviders()).resolves.toEqual([]);
    });

    it('refuses an unknown slug', async () => {
      const { svc } = build();
      await expect(svc.start('nope', 'login')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('signIn', () => {
    it('signs in the user an identity is linked to, by provider + sub', async () => {
      const { svc, users, identityRepo } = build({
        identities: [{ id: 3, userId: 7, providerId: 1, subject: 'g-123' }],
        claims: { email: 'other@elsewhere.org', emailVerified: false },
      });
      await expect(svc.signIn(flow(), 'code=c&state=s')).resolves.toMatchObject({ id: 7 });
      expect(users.findByEmail).not.toHaveBeenCalled();
      expect(identityRepo.update).toHaveBeenCalledWith(3, expect.objectContaining({ email: 'other@elsewhere.org' }));
    });

    it('links a first sign-in by verified email when the provider allows it, and tells the user', async () => {
      const { svc, identities, mail } = build();
      await expect(svc.signIn(flow(), 'code=c')).resolves.toMatchObject({ id: 7 });
      expect(identities).toEqual([expect.objectContaining({ userId: 7, providerId: 1, subject: 'g-123' })]);
      await new Promise((r) => setImmediate(r));
      expect(mail.send).toHaveBeenCalledWith(expect.objectContaining({ to: 'alice@example.com' }));
    });

    it('links an invited account whose invitation is pending, and confirms its email', async () => {
      const { svc, users, identities } = build({
        userByEmail: { ...ALICE, isEmailConfirmed: false, invitedAt: new Date() },
      });
      await expect(svc.signIn(flow(), 'code=c')).resolves.toMatchObject({ id: 7 });
      expect(identities).toHaveLength(1);
      expect(users.update).toHaveBeenCalledWith(7, { isEmailConfirmed: true });
    });

    it('never links a self-registered account whose email is unconfirmed (pre-hijacking)', async () => {
      const { svc, users, identities } = build({ userByEmail: { ...ALICE, isEmailConfirmed: false } });
      await expect(svc.signIn(flow(), 'code=c')).rejects.toMatchObject({ response: SSO_NOT_LINKED });
      expect(identities).toHaveLength(0);
      expect(users.update).not.toHaveBeenCalled();
    });

    it.each([
      ['the email is not verified', { claims: { emailVerified: false } }],
      ['linking by email is off', { provider: { linkByEmail: false } }],
      ['no account has the email', { userByEmail: null }],
      [
        'the user already linked another account of this provider',
        { identities: [{ userId: 7, providerId: 1, subject: 'g-old' }] },
      ],
    ])('refuses with SSO_NOT_LINKED when %s', async (_why, opts: Opts) => {
      const { svc } = build(opts);
      await expect(svc.signIn(flow(), 'code=c')).rejects.toMatchObject({ response: SSO_NOT_LINKED });
    });

    it.each(['G-123', 'g-123 ', 'ǵ-123', 'g-123\u200b'])(
      'never takes %j for g-123, even if the database says they are equal',
      async (subject) => {
        const { svc, identityRepo } = build({ claims: { subject, email: null } });
        identityRepo.findOneBy.mockResolvedValue({ id: 3, userId: 7, providerId: 1, subject: 'g-123' });
        await expect(svc.signIn(flow(), 'code=c')).rejects.toMatchObject({ response: SSO_NOT_LINKED });
      },
    );

    it('links by email only the very same address, not a look-alike the database finds', async () => {
      const lookAlike = build({ claims: { email: 'álice@example.com' } }); // findByEmail still answers with alice
      await expect(lookAlike.svc.signIn(flow(), 'code=c')).rejects.toMatchObject({ response: SSO_NOT_LINKED });
      expect(lookAlike.identities).toHaveLength(0);

      const otherCase = build({ userByEmail: { ...ALICE, email: 'Alice@Example.com' } });
      await expect(otherCase.svc.signIn(flow(), 'code=c')).resolves.toMatchObject({ id: 7 });
    });

    it('refuses an email domain the provider does not allow, even for a linked identity', async () => {
      const { svc } = build({
        provider: { allowedDomains: 'corp.example' },
        identities: [{ id: 3, userId: 7, providerId: 1, subject: 'g-123' }],
      });
      await expect(svc.signIn(flow(), 'code=c')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('accepts a flow once only', async () => {
      const { svc } = build();
      const token = flow();
      await svc.signIn(token, 'code=c');
      await expect(svc.signIn(token, 'code=c')).rejects.toThrow('expired');
    });

    it('refuses a forged, plain-text, expired or link flow', async () => {
      const { svc, client } = build();
      const plain = JSON.stringify({ id: 'x', providerId: 1, purpose: 'login', expiresAt: Date.now() + 1e6 });
      const expired = sealFlow(
        { providerId: 1, purpose: 'login', state: 's', nonce: 'n', verifier: 'v' },
        Date.now() - FLOW_TTL_MS - 1,
      ).token;
      for (const bad of [plain, 'enc:v1:junk', expired, flow('link', { userId: 7 })]) {
        await expect(svc.signIn(bad, 'code=c')).rejects.toThrow('expired');
      }
      expect(client.exchange).not.toHaveBeenCalled();
    });

    it('refuses once the plugin is switched off mid-flow', async () => {
      const { svc } = build({ pluginOn: false });
      await expect(svc.signIn(flow(), 'code=c')).rejects.toThrow('expired');
    });
  });

  describe('link', () => {
    const me = { userId: 7, sessionId: 11 };

    it('links an IdP account whose email differs from the user’s', async () => {
      const { svc, identities } = build({
        provider: { linkByEmail: false },
        claims: { email: 'me@gmail.com', emailVerified: false },
      });
      await expect(svc.link(flow('link', me), 'code=c', me)).resolves.toMatchObject({
        providerName: 'Google',
        email: 'me@gmail.com',
      });
      expect(identities).toEqual([expect.objectContaining({ userId: 7, subject: 'g-123' })]);
    });

    it('only completes for the user and session that started it', async () => {
      const { svc, client } = build();
      await expect(svc.link(flow('link', me), 'code=c', { userId: 8, sessionId: 11 })).rejects.toThrow('expired');
      await expect(svc.link(flow('link', me), 'code=c', { userId: 7, sessionId: 12 })).rejects.toThrow('expired');
      await expect(svc.link(flow('login'), 'code=c', me)).rejects.toThrow('expired');
      expect(client.exchange).not.toHaveBeenCalled();
    });

    it('refuses an IdP account linked to someone else', async () => {
      const { svc } = build({ identities: [{ id: 3, userId: 9, providerId: 1, subject: 'g-123' }] });
      await expect(svc.link(flow('link', me), 'code=c', me)).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses a second account of the same provider', async () => {
      const { svc } = build({ identities: [{ id: 3, userId: 7, providerId: 1, subject: 'g-old' }] });
      await expect(svc.link(flow('link', me), 'code=c', me)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('identities', () => {
    it('unlinks only the user’s own identity', async () => {
      const { svc } = build({ identities: [{ id: 3, userId: 9, providerId: 1, subject: 'x' }] });
      await expect(svc.unlink(7, 3)).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.unlink(9, 3)).resolves.toBeUndefined();
    });
  });

  describe('after a password reset', () => {
    it('removes every identity, also while single sign-on is off, and tells the owner which', async () => {
      const { svc, identityRepo, mail, translator } = build({
        pluginOn: false,
        identities: [{ id: 3, userId: 7, providerId: 1 }],
      });
      await svc.unlinkAll(ALICE);
      expect(identityRepo.delete).toHaveBeenCalledWith({ userId: 7 });
      await new Promise((r) => setImmediate(r)); // the mail goes out in the background
      expect(mail.send).toHaveBeenCalledWith({
        to: 'alice@example.com',
        subject: 'email.sso.unlinked.subject',
        text: 'email.sso.unlinked.body',
      });
      expect(translator.t).toHaveBeenCalledWith(
        'en',
        'email.sso.unlinked.body',
        expect.objectContaining({ providers: 'Google' }),
      );
    });

    it('sends nothing when no account was linked', async () => {
      const { svc, identityRepo, mail } = build();
      await svc.unlinkAll(ALICE);
      await new Promise((r) => setImmediate(r));
      expect(identityRepo.delete).not.toHaveBeenCalled();
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('a failing mail server does not undo the removal', async () => {
      const { svc, identityRepo, mail } = build({ identities: [{ id: 3, userId: 7, providerId: 1 }] });
      mail.send.mockRejectedValue(new Error('smtp down'));
      await expect(svc.unlinkAll(ALICE)).resolves.toBeUndefined();
      expect(identityRepo.delete).toHaveBeenCalled();
    });
  });

  describe('admin', () => {
    const dto = { slug: 'corp', name: ' Corp SSO ', issuer: 'https://id.corp.example/realms/x', clientId: 'noa' };

    it('creates a provider after checking discovery, and never returns the secret', async () => {
      const { svc, client } = build();
      const created = await svc.createProvider({
        ...dto,
        clientSecret: 's3cret',
        allowedDomains: '@Corp.example, corp.example',
      });
      expect(client.check).toHaveBeenCalled();
      expect(created).toMatchObject({
        name: 'Corp SSO',
        hasClientSecret: true,
        allowedDomains: 'corp.example',
        linkByEmail: false,
      });
      expect(created).not.toHaveProperty('clientSecret');
    });

    it('refuses a plain-http issuer', async () => {
      const { svc } = build();
      await expect(svc.createProvider({ ...dto, issuer: 'http://id.corp.example' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('re-checks discovery only when the connection settings change, and keeps the secret unless told', async () => {
      const { svc, client, providerRepo } = build();
      await svc.updateProvider(1, { name: 'G' });
      expect(client.check).not.toHaveBeenCalled();
      expect(providerRepo.save).toHaveBeenLastCalledWith(expect.objectContaining({ clientSecret: 'shh' }));
      await svc.updateProvider(1, { clientSecret: '' });
      expect(client.check).toHaveBeenCalledWith(expect.objectContaining({ clientSecret: null }));
    });
  });
});

describe('helpers', () => {
  it('normalizeScopes puts openid first and refuses odd characters', () => {
    expect(normalizeScopes(undefined)).toBe('openid email profile');
    expect(normalizeScopes('email  openid groups')).toBe('openid email groups');
    expect(() => normalizeScopes('email "x"')).toThrow(BadRequestException);
  });

  it('normalizeDomains lowercases, dedupes and validates', () => {
    expect(normalizeDomains(' ')).toBeNull();
    expect(normalizeDomains('@A.example b.example,a.example')).toBe('a.example,b.example');
    expect(() => normalizeDomains('not a domain!')).toThrow(BadRequestException);
  });

  it('domainAllowed matches exact domains only', () => {
    expect(domainAllowed(null, null)).toBe(true);
    expect(domainAllowed('corp.example', 'a@corp.example')).toBe(true);
    expect(domainAllowed('corp.example', 'a@evil.corp.example')).toBe(false);
    expect(domainAllowed('corp.example', null)).toBe(false);
  });
});
