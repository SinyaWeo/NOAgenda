import {
	abandonRefresh,
	apiFetchAuth,
	clearToken,
	endServerSession,
	getToken,
	otherAccountSignedIn,
	refreshAccessToken,
	setPageAccount,
	setToken,
	signOutPending,
	switchAccount
} from './api';
import { effectiveZone } from './calendar';
import { isLocale } from './i18n/core';
import { setLocale } from './i18n/locale.svelte';
import { mfaGate } from './mfa.svelte';
import { isNetworkError, markStale, network } from './network.svelte';
import { cacheGet, cachePut, clearOfflineData, lastCacheUser, setCacheUser } from './offline-cache';
import { flushOutbox, forgetSending, loadOutbox } from './outbox.svelte';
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
	setPageAccount(user?.id ?? null);
	mfaGate.current = user?.mfaEnrollmentRequired === true;
	if (!user) mfaGate.holding = false;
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
			// The page on which the session ended may have been left before its copies were deleted (`sessionExpired`).
			if (!getToken()) await clearOfflineData({ keepQueue: true });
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
					void clearOfflineData({ keepQueue: true });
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
		if (res.status === 401) endSession();
		else if (res.ok) await signedIn((await res.json()) as User);
	} catch {
		// still offline
	}
}

export async function initializeAuth(): Promise<User | null> {
	if (refreshPromise) return refreshPromise;
	return refreshCurrentUser();
}

/**
 * Open the session of an account that just signed in on this page (its access token), and send what it left
 * waiting on this device. Null when the account could not be loaded.
 */
export async function startSession(accessToken: string): Promise<User | null> {
	setPageAccount(null); // whoever was shown until now, it is the new account's page from here
	setToken(accessToken);
	const user = await refreshCurrentUser();
	if (user) void flushOutbox();
	return user;
}

/**
 * Another window signed out or in, or this one was asleep meanwhile: follow what is true now. An event may come
 * late, after the next sign-in, so only the stored token counts.
 */
export function followOtherWindow(): void {
	if (!getToken()) {
		if (authSession.status === 'authenticated') endSession();
	} else if (otherAccountSignedIn()) switchAccount();
	else if (authSession.status === 'unauthenticated') void initializeAuth();
}

/** The session ended without a sign-out here: changes waiting to be sent stay for the next sign-in. */
function endSession(): void {
	abandonRefresh();
	clearToken();
	void clearOfflineData({ keepQueue: true });
	loadOutbox(null);
	setSession('unauthenticated', null);
}

/** Sign out: end the session on the server (revokes the refresh token), then clear local state. */
export async function logout(): Promise<void> {
	await endServerSession();
	clearAuthSession();
}

/** Forget the session and everything the account left on this browser. */
export function clearAuthSession() {
	clearToken();
	forgetSending();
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
