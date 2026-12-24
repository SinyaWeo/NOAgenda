import {
	apiFetchAuth,
	clearToken,
	endServerSession,
	getToken,
	refreshAccessToken,
	signOutPending
} from './api';
import { effectiveZone } from './calendar';
import { isLocale } from './i18n/core';
import { setLocale } from './i18n/locale.svelte';
import { mfaGate } from './mfa.svelte';
import { isNetworkError, markStale, network } from './network.svelte';
import { cacheGet, cachePut, clearOfflineData, lastCacheUser, setCacheUser } from './offline-cache';
import { loadOutbox } from './outbox.svelte';
import type { User } from './types';

type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

type AuthSession = {
	status: AuthStatus;
	user: User | null;
};

/** Who is signed in. Read `authSession.status` / `authSession.user`; change it only through this module. */
export const authSession = $state<AuthSession>({
	status: 'loading',
	user: null
});

function setSession(status: AuthStatus, user: User | null): void {
	authSession.status = status;
	authSession.user = user;
	mfaGate.current = user?.mfaEnrollmentRequired === true;
	// A signed-in user's saved language wins over this browser's guess.
	if (isLocale(user?.language)) setLocale(user.language);
}

/** The zone the signed-in user's calendar days are counted in (their profile zone; the browser's when signed out). */
export function userTimeZone(): string {
	return effectiveZone(authSession.user?.timezone);
}

/** Change fields of the signed-in user locally (after the server accepted them). */
export function patchCurrentUser(patch: Partial<User>): void {
	if (authSession.user) authSession.user = { ...authSession.user, ...patch };
}

let refreshPromise: Promise<User | null> | null = null;

/** The server answered with the signed-in account: remember it (and its offline copy) for this browser. */
async function signedIn(user: User): Promise<User> {
	await setCacheUser(user.id);
	loadOutbox(user.id);
	void cachePut('/users/me', user);
	setSession('authenticated', user);
	return user;
}

/**
 * The server cannot be reached, or cannot say right now who is signed in: open the session of the account that used this browser last, from its saved
 * copy, so its saved data can be read offline. The server checks the session again once it can be reached
 * (`revalidateSession`).
 */
async function restoreOffline(): Promise<User | null> {
	const last = lastCacheUser();
	const saved = last === null ? null : await cacheGet<User>('/users/me', last);
	if (!saved || !getToken()) {
		setSession('unauthenticated', null);
		return null;
	}
	await setCacheUser(saved.body.id);
	loadOutbox(saved.body.id);
	if (!network.online) markStale(saved.savedAt);
	setSession('authenticated', saved.body);
	return saved.body;
}

export async function refreshCurrentUser(): Promise<User | null> {
	// A sign-out the server has not heard of yet still counts: never open that session again.
	if (signOutPending()) clearToken();
	// No access token (e.g. it was cleared or expired long ago): a valid refresh cookie can still restore the session.
	if (!getToken()) {
		const refreshed = await refreshAccessToken();
		if (refreshed === 'rejected') {
			setSession('unauthenticated', null);
			return null;
		}
		if (refreshed !== 'ok') return restoreOffline();
	}

	authSession.status = 'loading';
	refreshPromise = (async () => {
		try {
			const res = await apiFetchAuth('/users/me');
			if (!res.ok) {
				if (res.status === 429 || res.status >= 500) return await restoreOffline();
				if (res.status === 401) {
					clearToken();
					void clearOfflineData();
				}
				setSession('unauthenticated', null);
				return null;
			}
			return await signedIn((await res.json()) as User);
		} catch (err) {
			if (isNetworkError(err)) return restoreOffline();
			setSession('unauthenticated', null);
			return null;
		} finally {
			refreshPromise = null;
		}
	})();

	return refreshPromise;
}

/**
 * Back online: check that the session opened offline is still valid, without the loading screen. A session
 * that ended meanwhile signs out; a failure to reach the server keeps things as they are.
 */
export async function revalidateSession(): Promise<void> {
	if (authSession.status !== 'authenticated') return;
	try {
		const res = await apiFetchAuth('/users/me');
		if (res.status === 401) clearAuthSession();
		else if (res.ok) await signedIn((await res.json()) as User);
	} catch {
		// still offline
	}
}

export async function initializeAuth(): Promise<User | null> {
	if (refreshPromise) return refreshPromise;
	return refreshCurrentUser();
}

/** Sign out: end the session on the server (revokes the refresh token), then clear local state. */
export async function logout(): Promise<void> {
	await endServerSession();
	clearAuthSession();
}

export function clearAuthSession() {
	clearToken();
	void clearOfflineData();
	loadOutbox(null);
	setSession('unauthenticated', null);
}

export async function getCurrentUser(): Promise<User | null> {
	if (refreshPromise) return refreshPromise;
	if (authSession.status === 'authenticated' && authSession.user !== null) {
		return authSession.user;
	}
	return refreshCurrentUser();
}
