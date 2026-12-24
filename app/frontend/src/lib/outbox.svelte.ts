import { ApiError, apiFetchAuth, apiSendAuth } from './api';
import { t } from './i18n/translate';
import { needsMfaEnrollment } from './mfa.svelte';
import { isNetworkError, network } from './network.svelte';
import { isQueueable, parseOutbox, replayOutcome, type OutboxEntry, type QueueMethod } from './outbox';
import { showToast } from './toast.svelte';

/**
 * Changes made offline that wait for a connection (`outbox.entries`, oldest first). Kept per account in
 * localStorage, so they survive a reload; deleted with the account's other offline data at sign-out
 * (`clearOfflineData`). Which changes may wait is decided in `outbox.ts`.
 *
 * Sent at most once: every change gets its own key before its first try, sent as `Idempotency-Key`, so the
 * server answers a repeat with what it created the first time (`IdempotencyService`) — e.g. when the answer was
 * lost while the connection came back. Windows of the app (an installed app and a browser tab) share the queue
 * and take turns sending it (Web Locks), each reading the stored queue afresh before every step.
 */
export const outbox = $state<{ entries: OutboxEntry[] }>({ entries: [] });

const STORAGE_PREFIX = 'noa.outbox.';
/** How long to wait before sending again when the server answers that it cannot right now. */
const RETRY_MS = 30_000;
let userId: number | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;

function save(): void {
	if (userId === null) return;
	try {
		if (outbox.entries.length) localStorage.setItem(STORAGE_PREFIX + userId, JSON.stringify(outbox.entries));
		else localStorage.removeItem(STORAGE_PREFIX + userId);
	} catch {
		// storage full or blocked: the queue still lives until the page is closed
	}
}

/** Load the queue of the signed-in account (null: nobody, empty queue). */
export function loadOutbox(id: number | null): void {
	userId = id;
	syncOutbox();
}

/** Read the stored queue again (another window may have added to it or sent some of it). */
export function syncOutbox(): void {
	outbox.entries =
		userId === null || typeof localStorage === 'undefined'
			? []
			: parseOutbox(localStorage.getItem(STORAGE_PREFIX + userId));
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
 * first, so the order is kept.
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
		outbox.entries.push({ id, method, path, body, createdAt: Date.now() });
		save();
	});
	showToast(t('offline.queued'), 'info');
	return QUEUED;
}

let flushing: Promise<void> | null = null;

/** Send the queued changes, oldest first; stops at the first one that has to wait. */
export function flushOutbox(): Promise<void> {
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
				if (!entry) break;
				let status: number | 'network';
				let needsMfaSetup = false;
				try {
					const res = await apiFetchAuth(entry.path, {
						method: entry.method,
						headers: { 'Content-Type': 'application/json', ...headersFor(entry.method, entry.id) },
						body: JSON.stringify(entry.body)
					});
					status = res.status;
					needsMfaSetup = await needsMfaEnrollment(res);
				} catch (err) {
					if (!isNetworkError(err)) throw err;
					status = 'network';
				}
				const outcome = replayOutcome(status, needsMfaSetup);
				// Without a connection, coming back online sends them; a busy server has to be asked again.
				if (outcome === 'retry' && network.online) retry = setTimeout(() => void flushOutbox(), RETRY_MS);
				if (outcome !== 'done' && outcome !== 'dropped') break;
				outbox.entries = outbox.entries.filter((e) => e.id !== entry.id);
				save();
				if (outcome === 'done') sent++;
				else dropped++;
			}
		});
		if (dropped) showToast(t('offline.syncFailed', { count: dropped }), 'error', 10_000);
		// The page shows the changes already; a reload brings the server's own version (e.g. new task ids).
		if (sent)
			showToast(t('offline.synced', { count: sent }), 'success', 10_000, {
				label: t('offline.reload'),
				run: () => window.location.reload()
			});
	})().finally(() => {
		flushing = null;
	});
	return flushing;
}
