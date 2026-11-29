import { randomToken } from '../../common/tokens';
import { isEncrypted, secretBox } from '../../common/secret-box';

/**
 * One sign-in (or link) with an identity provider, from `start` to `callback`. The state, nonce and PKCE
 * verifier are sealed (encrypted and authenticated, so the browser can neither read nor change them) and
 * handed to the page, which keeps them in sessionStorage and sends them back with the answer from the IdP.
 * That ties the answer to the tab that started the sign-in (no login CSRF) without a cookie.
 */
export type OidcPurpose = 'login' | 'link';

export interface OidcFlow {
  /** Single use: remembered once the flow has been completed. */
  id: string;
  providerId: number;
  purpose: OidcPurpose;
  state: string;
  nonce: string;
  verifier: string;
  /** `link` only: the signed-in user and session that started it. */
  userId?: number;
  sessionId?: number;
  /** Epoch ms after which the flow is refused. */
  expiresAt: number;
}

/** Time the user has at the IdP (choosing an account, entering a password and maybe a code). */
export const FLOW_TTL_MS = 10 * 60 * 1000;
const CONTEXT = 'oidc.flow';

export function sealFlow(
  flow: Omit<OidcFlow, 'id' | 'expiresAt'>,
  now = Date.now(),
): { token: string; flow: OidcFlow } {
  const full: OidcFlow = { ...flow, id: randomToken(16), expiresAt: now + FLOW_TTL_MS };
  return { token: secretBox().encrypt(JSON.stringify(full), CONTEXT), flow: full };
}

/** The flow, or null when the token is forged, damaged or expired. */
export function openFlow(token: string, now = Date.now()): OidcFlow | null {
  // decrypt() passes plain text through (legacy column values): a forged, unencrypted flow must not.
  if (!isEncrypted(token)) return null;
  try {
    const flow = JSON.parse(secretBox().decrypt(token, CONTEXT)) as OidcFlow;
    if (typeof flow?.id !== 'string' || typeof flow.providerId !== 'number' || flow.expiresAt <= now) return null;
    return flow;
  } catch {
    return null;
  }
}
