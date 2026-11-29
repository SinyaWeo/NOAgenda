import { apiError, apiFetch, apiPostAuth } from './api';
import { t } from './i18n/index';

/**
 * Single sign-on (OpenID Connect). `start` asks the server for the identity provider's address and a sealed
 * "flow" (state, nonce and PKCE verifier the browser cannot read or change). The flow is kept in this tab's
 * sessionStorage until the provider sends the browser back to `/user/login/sso`, which hands both to the
 * server. Another tab or site cannot complete a sign-in this tab did not start.
 */
export type SsoPurpose = 'login' | 'link';

export interface PendingSso {
	flow: string;
	purpose: SsoPurpose;
	/** Page to open afterwards (checked with safeRedirect for sign-in). */
	returnTo: string;
}

const KEY = 'noa.sso.pending';

/** Remember the flow for the way back; false when this browser does not allow it. */
export function savePendingSso(pending: PendingSso): boolean {
	try {
		sessionStorage.setItem(KEY, JSON.stringify(pending));
		return true;
	} catch {
		return false;
	}
}

/** The flow this tab started, once: it is removed as it is read. */
export function takePendingSso(): PendingSso | null {
	try {
		const raw = sessionStorage.getItem(KEY);
		sessionStorage.removeItem(KEY);
		if (!raw) return null;
		const p = JSON.parse(raw) as Partial<PendingSso>;
		if (typeof p.flow !== 'string' || (p.purpose !== 'login' && p.purpose !== 'link')) return null;
		return { flow: p.flow, purpose: p.purpose, returnTo: typeof p.returnTo === 'string' ? p.returnTo : '' };
	} catch {
		return null;
	}
}

/** Send the browser to the identity provider: to sign in, or (signed in) to link an account. */
export async function startSso(slug: string, purpose: SsoPurpose, returnTo: string): Promise<void> {
	const path = encodeURIComponent(slug);
	let answer: { url: string; flow: string };
	if (purpose === 'login') {
		const res = await apiFetch(`/auth/oidc/${path}/start`, { method: 'POST' });
		if (!res.ok) throw await apiError(res, t('auth.sso.startFailed'));
		answer = await res.json();
	} else {
		answer = await apiPostAuth<{ url: string; flow: string }>(`/user/identities/${path}/link`, {});
	}
	if (!savePendingSso({ flow: answer.flow, purpose, returnTo }))
		throw new Error(t('auth.sso.storageBlocked'));
	window.location.assign(answer.url);
}

/** The answer from the provider, as the server wants it: the query string, or null for none. */
export function providerAnswer(search: string): { query: string; error: string | null } | null {
	const params = new URLSearchParams(search);
	if (params.has('error')) return { query: params.toString(), error: params.get('error') };
	return params.has('code') ? { query: params.toString(), error: null } : null;
}
