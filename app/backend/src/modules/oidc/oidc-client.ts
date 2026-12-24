import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import type { Configuration, CustomFetch } from 'openid-client';
import { publicFetch } from '../../common/public-fetch';

/**
 * The only file that talks to `openid-client`. The library is ESM-only, so it is loaded lazily with
 * `import()` on first use: nothing else (and no jest suite that does not exercise it) has to load it.
 * Services and tests use this class and mock it.
 */
type OidcLib = typeof import('openid-client');
let lib: Promise<OidcLib> | undefined;
const load = (): Promise<OidcLib> => (lib ??= import('openid-client'));

/** Issuers on internal addresses (a Keycloak on the LAN) only when asked for. Always https. */
export const allowPrivateIssuers = (): boolean => process.env.OIDC_ALLOW_PRIVATE_ISSUERS === 'true';

/** How long a provider's discovery document (endpoints, keys location) is reused. */
const DISCOVERY_TTL_MS = 60 * 60 * 1000;

/** What a provider needs to talk to its IdP. `version` changes whenever the admin edits the provider. */
export interface OidcProviderSettings {
  id: number;
  issuer: string;
  clientId: string;
  clientSecret: string | null;
  version: number;
}

/** What the browser is sent to, and what must come back with the answer (kept in the sealed flow). */
export interface OidcAuthRequest {
  url: string;
  state: string;
  nonce: string;
  verifier: string;
}

export interface OidcChecks {
  state: string;
  nonce: string;
  verifier: string;
}

/** The verified facts about the person who signed in at the IdP. */
export interface OidcClaims {
  subject: string;
  email: string | null;
  emailVerified: boolean;
}

@Injectable()
export class OidcClient {
  private readonly logger = new Logger(OidcClient.name);
  private readonly cache = new Map<number, { version: number; until: number; config: Promise<Configuration> }>();

  /**
   * Every request to an IdP (discovery, keys, token, userinfo) goes to a public address only, checked on the
   * DNS answer it connects to.
   */
  private readonly guardedFetch: CustomFetch = async (url, options) => {
    const { body, ...init } = options;
    if (!allowPrivateIssuers()) {
      if (body instanceof ArrayBuffer || body instanceof ReadableStream) throw new Error('Unsupported request body');
      const text = body instanceof URLSearchParams ? body.toString() : (body ?? undefined);
      return publicFetch(url, { ...init, body: text });
    }
    // A copy is backed by a plain ArrayBuffer, which is what fetch's BodyInit accepts.
    return fetch(url, { ...init, body: body instanceof Uint8Array ? new Uint8Array(body) : body });
  };

  private async configure(p: OidcProviderSettings): Promise<Configuration> {
    const client = await load();
    return client.discovery(
      new URL(p.issuer),
      p.clientId,
      p.clientSecret || undefined,
      p.clientSecret ? undefined : client.None(),
      { [client.customFetch]: this.guardedFetch },
    );
  }

  private config(p: OidcProviderSettings): Promise<Configuration> {
    const hit = this.cache.get(p.id);
    if (hit && hit.version === p.version && hit.until > Date.now()) return hit.config;
    const config = this.configure(p);
    this.cache.set(p.id, { version: p.version, until: Date.now() + DISCOVERY_TTL_MS, config });
    // A failed discovery is not remembered: the next sign-in tries again.
    config.catch(() => this.cache.delete(p.id));
    return config;
  }

  /** Check that the issuer publishes a usable OpenID configuration (when the admin saves a provider). */
  async check(p: OidcProviderSettings): Promise<void> {
    this.cache.delete(p.id);
    try {
      await this.configure(p);
    } catch (e) {
      throw new BadRequestException(`Could not read the OpenID configuration of the issuer: ${message(e)}`);
    }
  }

  /** Authorization code flow with PKCE, state and nonce. */
  async authorizationRequest(p: OidcProviderSettings, redirectUri: string, scopes: string): Promise<OidcAuthRequest> {
    const client = await load();
    const config = await this.config(p).catch((e: unknown) => {
      this.logger.warn(`OIDC discovery for provider ${p.id} failed: ${message(e)}`);
      throw new BadRequestException('The identity provider cannot be reached right now');
    });
    const verifier = client.randomPKCECodeVerifier();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: redirectUri,
      scope: scopes,
      response_type: 'code',
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state,
      nonce,
    });
    return { url: url.href, state, nonce, verifier };
  }

  /**
   * Trade the answer from the IdP (the query string it sent the browser back with) for verified claims.
   * Checks state, nonce, PKCE and the ID token (signature, issuer, audience, expiry). Fetches the email from
   * the userinfo endpoint when the ID token does not carry it.
   */
  async exchange(p: OidcProviderSettings, redirectUri: string, query: string, checks: OidcChecks): Promise<OidcClaims> {
    const client = await load();
    const failed = (e: unknown): never => {
      this.logger.warn(`OIDC sign-in with provider ${p.id} failed: ${message(e)}`);
      throw new UnauthorizedException('Sign-in with the identity provider failed');
    };
    try {
      const config = await this.config(p);
      // The redirect URI is ours, never taken from the client: only the query string comes from the browser.
      const current = new URL(redirectUri);
      current.search = new URLSearchParams(query).toString();
      const tokens = await client.authorizationCodeGrant(config, current, {
        pkceCodeVerifier: checks.verifier,
        expectedState: checks.state,
        expectedNonce: checks.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (!claims?.sub) return failed(new Error('no ID token'));
      let email = typeof claims.email === 'string' ? claims.email : null;
      let emailVerified = claims.email_verified === true;
      if (!email && tokens.access_token && config.serverMetadata().userinfo_endpoint) {
        const info = await client.fetchUserInfo(config, tokens.access_token, claims.sub);
        email = typeof info.email === 'string' ? info.email : null;
        emailVerified = info.email_verified === true;
      }
      return { subject: claims.sub, email: email?.trim().toLowerCase() || null, emailVerified };
    } catch (e) {
      if (e instanceof UnauthorizedException) throw e;
      return failed(e);
    }
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
