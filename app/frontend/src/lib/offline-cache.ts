/**
 * Copies of recent API reads, so the app can show the last data it saw while offline (`call()` in api.ts).
 *
 * - Per user: one Cache Storage cache `noa-data-<userId>`, so one account never sees another's copy.
 * - Only everyday reads are kept (`isCacheablePath`); account security, admin and secret-bearing endpoints
 *   never are.
 * - Everything is deleted at sign-out (`clearOfflineData`) and when another account signs in on this browser.
 *   When a session ends by itself (expired, revoked) the copies go too, but the changes waiting to be sent stay
 *   for the same account's next sign-in.
 */

const PREFIX = 'noa-data-';
/** Most copies kept per user; the oldest written are dropped first. */
export const MAX_ENTRIES = 300;
/** Who used this browser last (to drop their data when someone else signs in). */
const LAST_USER_KEY = 'noa.lastUserId';
/** localStorage keys (followed by the user id, some with more after a dot) that hold a user's data: the offline queue, what
 * is being sent right now, and what the server refused (`outbox.svelte.ts`). */
export const USER_STORAGE_PREFIXES = ['noa.outbox.', 'noa.outboxSending.', 'noa.outboxRefused.'];
const SAVED_AT = 'x-noa-saved-at';

/**
 * Read endpoints worth having offline, each one listed in full (path without the query; `:id` is a number). Not
 * here on purpose: who a project is shared with, team members, the people picker, public links, version history
 * and the trash.
 */
const CACHEABLE = [
	'/users/me',
	'/tasks',
	'/tasks/count',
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
	'/nodes/:id/documents',
	'/nodes/:id/documents/:id',
	'/ideas',
	'/ideas/:id/documents',
	'/ideas/:id/documents/:id',
	'/labels',
	'/filters',
	'/teams',
	'/comments',
	'/attachments',
	'/notifications',
	'/templates',
	'/dependencies'
].map((route) => new RegExp(`^${route.replaceAll(':id', '\\d+')}$`));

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

/** Delete the stored keys and caches that `match` (given what follows the prefix, a user id). */
async function forget(prefixes: readonly string[], match: (id: string) => boolean): Promise<void> {
	if (typeof localStorage !== 'undefined') {
		const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
		for (const key of keys) {
			const prefix = prefixes.find((p) => key?.startsWith(p));
			if (key && prefix && match(key.slice(prefix.length).split('.')[0])) localStorage.removeItem(key);
		}
	}
	if (typeof caches === 'undefined') return;
	try {
		for (const name of await caches.keys())
			if (name.startsWith(PREFIX) && match(name.slice(PREFIX.length))) await caches.delete(name);
	} catch {
		// nothing to delete
	}
}

/**
 * Set whose copies are read and written. What any other account left on this browser is deleted first, also
 * when an earlier clean-up was cut off.
 */
export async function setCacheUser(userId: number | null): Promise<void> {
	if (currentUser !== userId) currentUser = null;
	if (userId === null) return;
	await forget(USER_STORAGE_PREFIXES, (id) => id !== String(userId));
	currentUser = userId;
	try {
		if (typeof localStorage !== 'undefined') localStorage.setItem(LAST_USER_KEY, String(userId));
	} catch {
		// storage full or blocked: the app works, it just cannot start offline
	}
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
		// The account itself stays: the app cannot start offline without it, and it is read only at the start.
		const me = keyFor('/users/me');
		const keys = (await cache.keys()).filter((request) => request.url !== me);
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

/**
 * Delete every saved copy on this browser and, unless `keepQueue`, the changes waiting to be sent. Signing out
 * deletes both; a session that ended by itself keeps the queue, which the same account sends after signing in.
 */
export async function clearOfflineData({ keepQueue = false } = {}): Promise<void> {
	currentUser = null;
	if (typeof localStorage !== 'undefined') localStorage.removeItem(LAST_USER_KEY);
	await forget(keepQueue ? [] : USER_STORAGE_PREFIXES, () => true);
}
