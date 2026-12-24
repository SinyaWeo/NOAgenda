import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, QueryFailedError, Repository } from 'typeorm';
import { omit } from '../../common/omit';
import { UserService } from '../user/user.service';
import type { User } from '../user/user.entity';
import { PluginService } from '../plugin/plugin.service';
import { MailService } from '../mail/mail.service';
import { Translator } from '../../i18n/translator.service';
import { mailGreeting } from '../../i18n/mail-greeting';
import { SSO_PLUGIN_KEY } from '../plugins/sso/sso.plugin';
import { OidcProvider } from './oidc-provider.entity';
import { UserIdentity } from './user-identity.entity';
import { OidcClient, type OidcClaims, type OidcProviderSettings } from './oidc-client';
import { openFlow, sealFlow, type OidcFlow, type OidcPurpose } from './oidc-flow';
import type { CreateOidcProviderDto, UpdateOidcProviderDto } from './dto/oidc.dto';

/** The frontend page the IdP sends the browser back to; register it at the IdP as the redirect URI. */
export const SSO_CALLBACK_PATH = '/user/login/sso';

/** A sign-in at the IdP that matches no account here (the frontend explains it). */
export const SSO_NOT_LINKED = { code: 'SSO_NOT_LINKED', message: 'No account is linked to this sign-in' };

export type OidcProviderView = Omit<OidcProvider, 'clientSecret'> & { hasClientSecret: boolean };

export interface PublicOidcProvider {
  slug: string;
  name: string;
}

export interface IdentityView {
  id: number;
  providerId: number;
  providerSlug: string;
  providerName: string;
  email: string | null;
  createdAt: Date;
  lastLoginAt: Date | null;
}

/** Who is linking: the signed-in user and the session that started the flow. */
export interface Linker {
  userId: number;
  sessionId?: number;
}

const SCOPE = /^[\x21\x23-\x5b\x5d-\x7e]+$/;
const DOMAIN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** `openid` first, no duplicates, only characters RFC 6749 allows in a scope. */
export function normalizeScopes(raw: string | undefined): string {
  const scopes = (raw ?? '').split(/\s+/).filter(Boolean);
  const bad = scopes.find((s) => !SCOPE.test(s));
  if (bad) throw new BadRequestException(`Invalid scope "${bad}"`);
  return [...new Set(['openid', ...(scopes.length ? scopes : ['email', 'profile'])])].join(' ');
}

/** Lowercase domains (commas or spaces between them, an optional leading @), or null for "any". */
export function normalizeDomains(raw: string | undefined | null): string | null {
  const list = (raw ?? '')
    .split(/[\s,]+/)
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
  const bad = list.find((d) => !DOMAIN.test(d));
  if (bad) throw new BadRequestException(`Invalid email domain "${bad}"`);
  return list.length ? [...new Set(list)].join(',') : null;
}

/** What a notice by email needs to know about its recipient. */
type MailedUser = Pick<User, 'id' | 'email' | 'username' | 'language' | 'isEmailConfirmed'>;

/** May an account with this email address be used with the provider? Exact domain match, no subdomains. */
export function domainAllowed(allowedDomains: string | null, email: string | null): boolean {
  if (!allowedDomains) return true;
  const domain = email?.split('@').pop()?.toLowerCase();
  return !!domain && allowedDomains.split(',').includes(domain);
}

function view(p: OidcProvider): OidcProviderView {
  return { ...omit(p, 'clientSecret'), hasClientSecret: !!p.clientSecret };
}

function isDuplicate(e: unknown): boolean {
  return e instanceof QueryFailedError && (e.driverError as { code?: string } | undefined)?.code === 'ER_DUP_ENTRY';
}

/**
 * Single sign-on via OpenID Connect. Sign-in only ever reaches an account that already exists: through an
 * identity linked earlier (provider + `sub`), or, where the admin allows it, by the email address the
 * provider has verified. Opening the session afterwards is AuthService's job (`completeSignIn`), so the
 * same lock, email-verification and 2FA rules apply as for a password.
 */
@Injectable()
export class OidcService {
  private readonly logger = new Logger(OidcService.name);
  /** Ids of completed flows, with when they may be forgotten (they expire by then anyway). */
  private readonly usedFlows = new Map<string, number>();

  constructor(
    @InjectRepository(OidcProvider) private readonly providers: Repository<OidcProvider>,
    @InjectRepository(UserIdentity) private readonly identities: Repository<UserIdentity>,
    private readonly users: UserService,
    private readonly plugins: PluginService,
    private readonly mail: MailService,
    private readonly translator: Translator,
    private readonly client: OidcClient,
  ) {}

  redirectUri(): string {
    return this.mail.link(SSO_CALLBACK_PATH);
  }

  async enabled(): Promise<boolean> {
    return (await this.plugins.enabledKeys()).includes(SSO_PLUGIN_KEY);
  }

  /** The sign-in buttons: enabled providers while the plugin is on. */
  async publicProviders(): Promise<PublicOidcProvider[]> {
    if (!(await this.enabled())) return [];
    const rows = await this.providers.find({ where: { enabled: true }, order: { sortOrder: 'ASC', name: 'ASC' } });
    return rows.map((p) => ({ slug: p.slug, name: p.name }));
  }

  private settings(p: OidcProvider): OidcProviderSettings {
    return {
      id: p.id,
      issuer: p.issuer,
      clientId: p.clientId,
      clientSecret: p.clientSecret,
      version: p.updatedAt?.getTime() ?? 0,
    };
  }

  /** Begin a sign-in (`login`) or, for a signed-in user, linking an account (`link`). */
  async start(slug: string, purpose: OidcPurpose, linker?: Linker): Promise<{ url: string; flow: string }> {
    const provider = (await this.enabled()) ? await this.providers.findOneBy({ slug, enabled: true }) : null;
    if (!provider) throw new NotFoundException('Unknown sign-in provider');
    const request = await this.client.authorizationRequest(
      this.settings(provider),
      this.redirectUri(),
      provider.scopes,
    );
    const { token } = sealFlow({
      providerId: provider.id,
      purpose,
      state: request.state,
      nonce: request.nonce,
      verifier: request.verifier,
      ...(purpose === 'link' && linker ? { userId: linker.userId, sessionId: linker.sessionId } : {}),
    });
    return { url: request.url, flow: token };
  }

  /** Check the flow, exchange the answer at the IdP, and apply the provider's domain rule. */
  private async complete(
    token: string,
    query: string,
    purpose: OidcPurpose,
    linker?: Linker,
  ): Promise<{ flow: OidcFlow; provider: OidcProvider; claims: OidcClaims }> {
    const expired = () => new UnauthorizedException('The sign-in has expired, please start again');
    const flow = openFlow(token);
    if (!flow || flow.purpose !== purpose) throw expired();
    if (purpose === 'link' && (flow.userId !== linker?.userId || flow.sessionId !== linker?.sessionId)) throw expired();
    this.forgetOldFlows();
    if (this.usedFlows.has(flow.id)) throw expired();
    const provider = (await this.enabled())
      ? await this.providers.findOneBy({ id: flow.providerId, enabled: true })
      : null;
    if (!provider) throw expired();
    // Used up before the exchange: an authorization code is single-use anyway, and checked again below
    // because two requests with the same flow could both have passed the check above.
    if (this.usedFlows.has(flow.id)) throw expired();
    this.usedFlows.set(flow.id, flow.expiresAt);
    const claims = await this.client.exchange(this.settings(provider), this.redirectUri(), query, flow);
    if (!domainAllowed(provider.allowedDomains, claims.email)) {
      throw new ForbiddenException('This account cannot be used here: its email domain is not allowed');
    }
    return { flow, provider, claims };
  }

  private forgetOldFlows(): void {
    const now = Date.now();
    for (const [id, until] of this.usedFlows) if (until <= now) this.usedFlows.delete(id);
  }

  /** The account the IdP answer signs in to. Throws 403 `SSO_NOT_LINKED` when there is none. */
  async signIn(token: string, query: string): Promise<User> {
    const { provider, claims } = await this.complete(token, query, 'login');
    const identity = await this.findIdentity(provider.id, claims.subject);
    let user: User | null;
    if (identity) {
      user = await this.users.findById(identity.userId);
      await this.identities.update(identity.id, { lastLoginAt: new Date(), email: claims.email });
    } else {
      user = await this.linkByEmail(provider, claims);
    }
    if (!user) {
      this.logger.warn(`SSO sign-in via "${provider.slug}" matches no account`);
      throw new ForbiddenException(SSO_NOT_LINKED);
    }
    this.logger.log(`SSO sign-in of user ${user.id} via "${provider.slug}"`);
    return user;
  }

  /**
   * First sign-in with this provider: link to the account with the same email address, if the provider has
   * verified that address and the admin allows it. Never a second account of the same provider: if the user
   * already linked one, a different one with the same address is not linked silently.
   * Only an account whose address is confirmed, or one the admin created whose invitation is still pending (its
   * password is random and nobody knows it): someone who registered with another person's address and never
   * confirmed it must not receive that person's SSO sign-in (pre-hijacking).
   */
  private async linkByEmail(provider: OidcProvider, claims: OidcClaims): Promise<User | null> {
    if (!provider.linkByEmail || !claims.email || !claims.emailVerified) return null;
    const user = await this.users.findByEmail(claims.email);
    // The database also finds look-alikes ("bén@" for "ben@"): only the very same address may be linked.
    if (!user || user.email.trim().toLowerCase() !== claims.email) return null;
    if (!user.isEmailConfirmed && !user.invitedAt) return null;
    if (await this.identities.existsBy({ userId: user.id, providerId: provider.id })) return null;
    try {
      await this.saveIdentity(user.id, provider.id, claims, new Date());
    } catch (e) {
      if (isDuplicate(e)) return null;
      throw e;
    }
    // A pending invitation: the provider has verified the very address the admin entered.
    if (!user.isEmailConfirmed) {
      await this.users.update(user.id, { isEmailConfirmed: true });
      user.isEmailConfirmed = true;
    }
    this.logger.log(`Linked user ${user.id} to "${provider.slug}" by verified email`);
    this.notifyLinked(user, provider);
    return user;
  }

  /**
   * Link the IdP account to the signed-in user who started the flow. The email at the IdP does not have to
   * match theirs: they proved both sides (this session and the IdP sign-in).
   */
  async link(token: string, query: string, linker: Linker): Promise<IdentityView> {
    const { provider, claims } = await this.complete(token, query, 'link', linker);
    const taken = await this.findIdentity(provider.id, claims.subject);
    if (taken && taken.userId !== linker.userId) {
      throw new ConflictException('This account is already linked to another user');
    }
    if (!taken && (await this.identities.existsBy({ userId: linker.userId, providerId: provider.id }))) {
      throw new ConflictException('You already linked an account of this provider; unlink it first');
    }
    let identity = taken;
    if (!identity) {
      try {
        identity = await this.saveIdentity(linker.userId, provider.id, claims, null);
      } catch (e) {
        if (isDuplicate(e)) throw new ConflictException('This account is already linked');
        throw e;
      }
      const user = await this.users.findById(linker.userId);
      if (user) this.notifyLinked(user, provider);
      this.logger.log(`User ${linker.userId} linked an account of "${provider.slug}"`);
    }
    return this.toView(identity, provider);
  }

  /** The identity with exactly this `sub`: checked here too, never left to how the database compares text. */
  private async findIdentity(providerId: number, subject: string): Promise<UserIdentity | null> {
    const row = await this.identities.findOneBy({ providerId, subject });
    return row?.subject === subject ? row : null;
  }

  private saveIdentity(userId: number, providerId: number, claims: OidcClaims, lastLoginAt: Date | null) {
    return this.identities.save(
      this.identities.create({ userId, providerId, subject: claims.subject, email: claims.email, lastLoginAt }),
    );
  }

  private toView(i: UserIdentity, p: Pick<OidcProvider, 'name' | 'slug'> | undefined): IdentityView {
    return {
      id: i.id,
      providerId: i.providerId,
      providerSlug: p?.slug ?? '',
      providerName: p?.name ?? '',
      email: i.email,
      createdAt: i.createdAt,
      lastLoginAt: i.lastLoginAt,
    };
  }

  /** The identities linked to a user (also for providers that are switched off). */
  async identitiesOf(userId: number): Promise<IdentityView[]> {
    const rows = await this.identities.find({ where: { userId }, order: { createdAt: 'ASC' } });
    if (!rows.length) return [];
    const providers = await this.providers.findBy({ id: In([...new Set(rows.map((r) => r.providerId))]) });
    const byId = new Map(providers.map((p) => [p.id, p]));
    return rows.map((r) => this.toView(r, byId.get(r.providerId)));
  }

  /** Remove one of the user's own identities. */
  async unlink(userId: number, identityId: number): Promise<void> {
    const result = await this.identities.delete({ id: identityId, userId });
    if (!result.affected) throw new NotFoundException('Linked account not found');
    this.logger.log(`User ${userId} unlinked identity ${identityId}`);
  }

  /** Admin: remove any identity (e.g. a lost or compromised IdP account). */
  async adminUnlink(identityId: number): Promise<void> {
    const result = await this.identities.delete({ id: identityId });
    if (!result.affected) throw new NotFoundException('Linked account not found');
    this.logger.log(`Admin unlinked identity ${identityId}`);
  }

  /**
   * After a password reset: remove every identity of the user, whether or not single sign-on is switched on, and
   * tell them which. Whoever had taken over the account may have linked their own, and it would outlive the reset.
   */
  async unlinkAll(user: MailedUser): Promise<void> {
    const linked = await this.identities.findBy({ userId: user.id });
    if (!linked.length) return;
    await this.identities.delete({ userId: user.id });
    this.logger.log(`Unlinked ${linked.length} identities of user ${user.id} after a password reset`);
    const names = await this.providers.find({
      where: { id: In(linked.map((i) => i.providerId)) },
      order: { name: 'ASC' },
    });
    this.notify(user, 'unlinked', { providers: names.map((p) => p.name).join(', ') });
  }

  private notifyLinked(user: MailedUser, provider: OidcProvider): void {
    this.notify(user, 'linked', { provider: provider.name });
  }

  private notify(user: MailedUser, what: 'linked' | 'unlinked', details: Record<string, string>): void {
    void (async () => {
      const app = await this.mail.appName().catch(() => 'NOAgenda');
      const args = { app, greeting: mailGreeting(this.translator, user), ...details };
      await this.mail.send({
        to: user.email,
        subject: this.translator.t(user.language, `email.sso.${what}.subject`, args),
        text: this.translator.t(user.language, `email.sso.${what}.body`, args),
      });
    })().catch((e: Error) => this.logger.warn(`SSO ${what} notice to user ${user.id} failed: ${e.message}`));
  }

  // ---- Admin: providers ----

  async listProviders(): Promise<OidcProviderView[]> {
    const rows = await this.providers.find({ order: { sortOrder: 'ASC', name: 'ASC' } });
    return rows.map(view);
  }

  private assertIssuer(issuer: string): void {
    if (new URL(issuer).protocol !== 'https:') {
      throw new BadRequestException('The issuer must use https');
    }
  }

  async createProvider(dto: CreateOidcProviderDto): Promise<OidcProviderView> {
    const issuer = dto.issuer.trim();
    this.assertIssuer(issuer);
    const row = this.providers.create({
      slug: dto.slug,
      name: dto.name.trim(),
      issuer,
      clientId: dto.clientId.trim(),
      clientSecret: dto.clientSecret || null,
      scopes: normalizeScopes(dto.scopes),
      linkByEmail: dto.linkByEmail ?? false,
      allowedDomains: normalizeDomains(dto.allowedDomains),
      enabled: dto.enabled ?? true,
      sortOrder: dto.sortOrder ?? 0,
    });
    await this.client.check({ id: 0, issuer, clientId: row.clientId, clientSecret: row.clientSecret, version: 0 });
    return view(await this.saveProvider(row));
  }

  async updateProvider(id: number, dto: UpdateOidcProviderDto): Promise<OidcProviderView> {
    const row = await this.providers.findOneBy({ id });
    if (!row) throw new NotFoundException('Provider not found');
    const before = this.settings(row);
    if (dto.slug !== undefined) row.slug = dto.slug;
    if (dto.name !== undefined) row.name = dto.name.trim();
    if (dto.issuer !== undefined) {
      row.issuer = dto.issuer.trim();
      this.assertIssuer(row.issuer);
    }
    if (dto.clientId !== undefined) row.clientId = dto.clientId.trim();
    if (dto.clientSecret !== undefined) row.clientSecret = dto.clientSecret || null;
    if (dto.scopes !== undefined) row.scopes = normalizeScopes(dto.scopes);
    if (dto.linkByEmail !== undefined) row.linkByEmail = dto.linkByEmail;
    if (dto.allowedDomains !== undefined) row.allowedDomains = normalizeDomains(dto.allowedDomains);
    if (dto.enabled !== undefined) row.enabled = dto.enabled;
    if (dto.sortOrder !== undefined) row.sortOrder = dto.sortOrder;
    const after = this.settings(row);
    if (
      after.issuer !== before.issuer ||
      after.clientId !== before.clientId ||
      after.clientSecret !== before.clientSecret
    ) {
      await this.client.check(after);
    }
    return view(await this.saveProvider(row));
  }

  private async saveProvider(row: OidcProvider): Promise<OidcProvider> {
    try {
      return await this.providers.save(row);
    } catch (e) {
      if (isDuplicate(e)) throw new ConflictException('Another provider already uses this slug');
      throw e;
    }
  }

  /** Delete a provider; the identities linked through it go with it. */
  async removeProvider(id: number): Promise<void> {
    const result = await this.providers.delete({ id });
    if (!result.affected) throw new NotFoundException('Provider not found');
    this.logger.log(`Admin removed SSO provider ${id}`);
  }
}
