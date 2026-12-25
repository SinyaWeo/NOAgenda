import { ApiError, apiFetchAuth, apiSendAuth } from './api';
import { t } from './i18n/translate';
import { needsMfaEnrollment } from './mfa.svelte';
import { isNetworkError, network } from './network.svelte';
import {
	isQueueable,
	parseOutbox,
	parseTexts,
	replayOutcome,
	writtenText,
	type OutboxEntry,
	type QueueMethod
} from './outbox';
import { showToast } from './toast.svelte';

/** Somebody else was changing the same thing at that moment: nothing was saved, and the same change may work now. */
async function isBusy(res: Response): Promise<boolean> {
	if (res.status !== 409) return false;
	const body: unknown = await res.json().catch(() => null);
	return typeof body === 'object' && body !== null && 'code' in body && body.code === 'BUSY';
}

/**
 * Changes made offline that wait for a connection (`outbox.entries`, oldest first). Kept per account in
 * localStorage, so they survive a reload and an expired session; deleted at sign-out and when another account
 * signs in (`offline-cache.ts`). Which changes may wait is decided in `outbox.ts`.
 *
 * `outbox.refused`: texts of tasks and ideas the server would not take, kept until the user dismisses them.
 * `outbox.stuck`: there is a connection, but the server cannot save the first change right now (it is retried).
 *
 * Sent at most once: every change gets its own key before its first try, sent as `Idempotency-Key`, so the
 * server answers a repeat with what it created the first time (`IdempotencyService`) — e.g. when the answer was
 * lost while the connection came back. Windows of the app (an installed app and a browser tab) share the queue
 * and take turns sending it (Web Locks), each reading the stored queue afresh before every step.
 */
export const outbox = $state<{ entries: OutboxEntry[]; refused: string[]; stuck: boolean }>({
	entries: [],
	refused: [],
	stuck: false
});

const STORAGE_PREFIX = 'noa.outbox.';
const REFUSED_PREFIX = 'noa.outboxRefused.';
/** How long to wait before sending again when the server answers that it cannot right now. */
const RETRY_MS = 30_000;
let userId: number | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;

/** Store a list under this account's key (nothing when empty); false when the browser's storage is full or blocked. */
function store(prefix: string, list: readonly unknown[]): boolean {
	if (userId === null) return false;
	try {
		if (list.length) localStorage.setItem(prefix + userId, JSON.stringify(list));
		else localStorage.removeItem(prefix + userId);
		return true;
	} catch {
		return false;
	}
}

const stored = (prefix: string): string | null =>
	userId === null || typeof localStorage === 'undefined' ? null : localStorage.getItem(prefix + userId);

/** Remember what the user wrote in a change the server refused. */
function keepRefused(entry: OutboxEntry): void {
	const text = writtenText(entry);
	if (!text) return;
	outbox.refused = [...outbox.refused, text];
	store(REFUSED_PREFIX, outbox.refused); // full storage: still shown until the page is closed
}

/** The user has seen (and copied, if wanted) the texts of refused changes. */
export function dismissRefused(): void {
	outbox.refused = [];
	store(REFUSED_PREFIX, []);
}

/** Changes waiting on this device whoever they belong to, for the sign-in page. */
export function waitingOnDevice(): number {
	if (typeof localStorage === 'undefined') return 0;
	return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
		.filter((key) => key?.startsWith(STORAGE_PREFIX))
		.reduce((sum, key) => sum + parseOutbox(localStorage.getItem(key as string)).length, 0);
}

/** Load the queue of the signed-in account (null: nobody, empty queue). */
export function loadOutbox(id: number | null): void {
	userId = id;
	outbox.stuck = false;
	syncOutbox();
	syncRefused();
}

/** Read the stored texts of refused changes again (another window may have added or dismissed some). */
export function syncRefused(): void {
	outbox.refused = parseTexts(stored(REFUSED_PREFIX));
}

/** Read the stored queue again (another window may have added to it or sent some of it). */
export function syncOutbox(): void {
	outbox.entries = parseOutbox(stored(STORAGE_PREFIX));
}

/** Run `fn` while no other window of the app works on this account's queue (without Web Locks: as it is). */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
	if (typeof navigator === 'undefined' || !navigator.locks) return fn();
	return navigator.locks.request(`noa-outbox-${userId}`, fn);
}

/** Answer of `apiWriteQueued` when the change was queued instead of sent. */
export const QUEUED = Object.freeze({ queued: true as const });
export type Queued = typeof QUEUED;

export const isQueued = (v: unknown): v is Queued => v === QUEUED;

/** The request headers of a change: creations carry their key, so a repeat cannot create twice. */
const headersFor = (method: QueueMethod, key: string): Record<string, string> =>
	method === 'POST' ? { 'Idempotency-Key': key } : {};

/**
 * Send a change that may wait for a connection (see `outbox.ts`): online it is sent as usual and its answer
 * returned; without a connection it is queued and `QUEUED` is returned. Changes queued earlier are sent
 * first, so the order is kept. When the browser cannot store it, it fails like any other change without a
 * connection, so the caller keeps what the user typed.
 */
export async function apiWriteQueued<T>(
	method: QueueMethod,
	path: string,
	body: unknown
): Promise<T | Queued> {
	// The same key for the first try and every repeat: if the first try reached the server but its answer
	// was lost, the queued copy then returns that result instead of creating another.
	const id = crypto.randomUUID();
	if (!isQueueable(method, path, body)) return apiSendAuth<T>(method, path, body, headersFor(method, id));
	syncOutbox();
	if (network.online && outbox.entries.length) await flushOutbox();
	// Nothing waiting: just try (offline, fetch fails at once). Else queue behind the earlier changes.
	if (!outbox.entries.length) {
		try {
			return await apiSendAuth<T>(method, path, body, headersFor(method, id));
		} catch (err) {
			if (!(err instanceof ApiError && err.status === 0)) throw err;
		}
	}
	await exclusive(async () => {
		syncOutbox();
		const entries = [...outbox.entries, { id, method, path, body, createdAt: Date.now() }];
		if (!store(STORAGE_PREFIX, entries)) throw new ApiError(t('offline.storageFull'), 0);
		outbox.entries = entries;
	});
	showToast(t('offline.queued'), 'info');
	return QUEUED;
}

let flushing: Promise<number> | null = null;

/** Send the queued changes, oldest first; stops at the first one that has to wait. Returns how many were saved. */
export function flushOutbox(): Promise<number> {
	if (flushing) return flushing;
	if (retry !== null) clearTimeout(retry);
	retry = null;
	flushing = (async () => {
		let sent = 0;
		let dropped = 0;
		await exclusive(async () => {
			for (;;) {
				// Another window may have sent some meanwhile: always work on the stored queue.
				syncOutbox();
				const entry = outbox.entries[0];
				if (!entry) {
					outbox.stuck = false;
					break;
				}
				let status: number | 'network';
				let needsMfaSetup = false;
				let busy = false;
				try {
					const res = await apiFetchAuth(entry.path, {
						method: entry.method,
						headers: { 'Content-Type': 'application/json', ...headersFor(entry.method, entry.id) },
						body: JSON.stringify(entry.body)
					});
					status = res.status;
					needsMfaSetup = await needsMfaEnrollment(res);
					busy = await isBusy(res);
				} catch (err) {
					// Another account signed in: the page starts over, the queue stays as it is.
					if (err instanceof ApiError) break;
					if (!isNetworkError(err)) throw err;
					status = 'network';
				}
				const outcome = replayOutcome(status, needsMfaSetup, busy);
				// Without a connection, coming back online sends them; a busy server has to be asked again.
				outbox.stuck = outcome === 'retry' && network.online;
				if (outbox.stuck) retry = setTimeout(() => void flushOutbox(), RETRY_MS);
				if (outcome !== 'done' && outcome !== 'dropped') break;
				outbox.entries = outbox.entries.filter((e) => e.id !== entry.id);
				if (outcome === 'done') sent++;
				else {
					dropped++;
					keepRefused(entry);
				}
				// Not stored: reading the queue again would send this change forever.
				if (!store(STORAGE_PREFIX, outbox.entries)) break;
			}
		});
		if (dropped) showToast(t('offline.syncFailed', { count: dropped }), 'error', 10_000);
		// The page shows the changes already; a reload brings the server's own version (e.g. new task ids).
		if (sent)
			showToast(t('offline.synced', { count: sent }), 'success', 10_000, {
				label: t('offline.reload'),
				run: () => window.location.reload()
			});
		return sent;
	})().finally(() => {
		flushing = null;
	});
	return flushing;
}
