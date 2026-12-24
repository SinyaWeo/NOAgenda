/**
 * Copies of recent API reads, so the app can show the last data it saw while offline (`call()` in api.ts).
 *
 * - Per user: one Cache Storage cache `noa-data-<userId>`, so one account never sees another's copy.
 * - Only everyday reads are kept (`isCacheablePath`); account security, admin and secret-bearing endpoints
 *   never are.
 * - Everything is deleted when the session ends (`clearOfflineData`, from sign-out and session expiry) or
 *   another account signs in on this browser.
 */

const PREFIX = 'noa-data-';
/** Most copies kept per user; the oldest written are dropped first. */
export const MAX_ENTRIES = 300;
/** Who used this browser last (to drop their data when someone else signs in). */
const LAST_USER_KEY = 'noa.lastUserId';
/** localStorage keys that hold a user's data and go with it (the offline queue, `outbox.svelte.ts`). */
export const USER_STORAGE_PREFIXES = ['noa.outbox.'];
const SAVED_AT = 'x-noa-saved-at';

/**
 * Read endpoints worth having offline, each one listed in full (path without the query; `:id` is a number). Not
 * here on purpose: who a project is shared with, team members, the people picker, public links, version history
 * and the trash.
 */
const CACHEABLE = [
	'/users/me',
	'/tasks',
	'/tasks/occurrences',
	'/tasks/:id',
	'/tasks/:id/assignees',
	'/tasks/:id/checklist',
	'/tasks/:id/completions',
	'/tasks/:id/labels',
	'/tasks/:id/relations',
	'/tasks/:id/reminders',
	'/projects',
	'/projects/stats',
	'/projects/:id',
	'/projects/:id/buckets',
	'/projects/:id/relations',
	'/nodes',
	'/nodes/:id',
	'/nodes/:id/tree',
	'/ideas',
	'/labels',
	'/filters',
	'/teams',
	'/comments',
	'/attachments',
	'/notifications',
	'/templates',
	'/dependencies'
].map((route) => new RegExp(`^${route.replace(':id', '\\d+')}$`));

/** True when a GET of `path` (as passed to the API helpers, query included) may be kept for offline use. */
export function isCacheablePath(path: string): boolean {
	if (/^https?:\/\//i.test(path)) return false;
	const bare = path.split(/[?#]/)[0];
	return CACHEABLE.some((route) => route.test(bare));
}

let currentUser: number | null = null;

const available = () => typeof caches !== 'undefined' && typeof location !== 'undefined';

/** The cache key for a path: a URL on our own origin that the service worker never serves. */
const keyFor = (path: string) => `${location.origin}/__noa-data${path.startsWith('/') ? path : '/' + path}`;

/**
 * Set whose copies are read and written. When another account than the last one on this browser signs in,
 * the earlier account's copies and queue are deleted first.
 */
export async function setCacheUser(userId: number | null): Promise<void> {
	currentUser = userId;
	if (userId === null || typeof localStorage === 'undefined') return;
	const last = localStorage.getItem(LAST_USER_KEY);
	if (last !== null && last !== String(userId)) await clearOfflineData();
	localStorage.setItem(LAST_USER_KEY, String(userId));
}

/** The account that used this browser last, if its data is still here. */
export function lastCacheUser(): number | null {
	if (typeof localStorage === 'undefined') return null;
	const v = Number(localStorage.getItem(LAST_USER_KEY));
	return Number.isInteger(v) && v > 0 ? v : null;
}

/** Keep `body` (parsed JSON) as the latest copy of `path` for the current user. */
export async function cachePut(path: string, body: unknown): Promise<void> {
	if (currentUser === null || !available() || !isCacheablePath(path)) return;
	// Serialize now: the caller may change the object (e.g. in $state, which writes through) meanwhile.
	const json = JSON.stringify(body);
	const user = currentUser;
	try {
		const cache = await caches.open(PREFIX + user);
		await cache.put(
			keyFor(path),
			new Response(json, {
				headers: { 'content-type': 'application/json', [SAVED_AT]: String(Date.now()) }
			})
		);
		// put() replaces an entry by deleting and appending it, so keys() lists the least recently written first.
		const keys = await cache.keys();
		for (const old of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) await cache.delete(old);
	} catch {
		// Storage full or blocked (private mode): the app works without the copy.
	}
}

/** The saved copy of `path` for `userId` (default: the current user), with when it was saved. */
export async function cacheGet<T>(
	path: string,
	userId: number | null = currentUser
): Promise<{ body: T; savedAt: number } | null> {
	if (userId === null || !available() || !isCacheablePath(path)) return null;
	try {
		const cache = await caches.open(PREFIX + userId);
		const res = await cache.match(keyFor(path));
		if (!res) return null;
		return { body: (await res.json()) as T, savedAt: Number(res.headers.get(SAVED_AT)) || Date.now() };
	} catch {
		return null;
	}
}

/** Delete every saved copy and offline queue on this browser (sign-out, session gone, another account). */
export async function clearOfflineData(): Promise<void> {
	currentUser = null;
	if (typeof localStorage !== 'undefined') {
		const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(
			(k): k is string => k !== null
		);
		for (const key of keys) {
			if (key === LAST_USER_KEY || USER_STORAGE_PREFIXES.some((p) => key.startsWith(p)))
				localStorage.removeItem(key);
		}
	}
	if (typeof caches === 'undefined') return;
	try {
		for (const name of await caches.keys()) if (name.startsWith(PREFIX)) await caches.delete(name);
	} catch {
		// nothing to delete
	}
}
