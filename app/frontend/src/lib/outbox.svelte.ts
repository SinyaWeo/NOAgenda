import { ApiError, apiFetchAuth, apiPatchAuth, apiPostAuth, apiPutAuth } from './api';
import { t } from './i18n/translate';
import { isNetworkError, network } from './network.svelte';
import { isQueueable, parseOutbox, replayOutcome, type OutboxEntry, type QueueMethod } from './outbox';
import { showToast } from './toast.svelte';

/**
 * Changes made offline that wait for a connection (`outbox.entries`, oldest first). Kept per account in
 * localStorage, so they survive a reload; deleted with the account's other offline data at sign-out
 * (`clearOfflineData`). Which changes may wait is decided in `outbox.ts`.
 *
 * Known limit: if the answer to a sent creation is lost after the server saved it, the change stays queued
 * and the task or idea is created twice on the next try.
 */
export const outbox = $state<{ entries: OutboxEntry[] }>({ entries: [] });

const STORAGE_PREFIX = 'noa.outbox.';
let userId: number | null = null;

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
	outbox.entries =
		id === null || typeof localStorage === 'undefined'
			? []
			: parseOutbox(localStorage.getItem(STORAGE_PREFIX + id));
}

/** Answer of `apiWriteQueued` when the change was queued instead of sent. */
export const QUEUED = Object.freeze({ queued: true as const });
export type Queued = typeof QUEUED;

export const isQueued = (v: unknown): v is Queued => v === QUEUED;

function send<T>(method: QueueMethod, path: string, body: unknown): Promise<T> {
	if (method === 'POST') return apiPostAuth<T>(path, body);
	if (method === 'PUT') return apiPutAuth<T>(path, body);
	return apiPatchAuth<T>(path, body);
}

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
	if (!isQueueable(method, path, body)) return send<T>(method, path, body);
	if (network.online && outbox.entries.length) await flushOutbox();
	// Nothing waiting: just try (offline, fetch fails at once). Else queue behind the earlier changes.
	if (!outbox.entries.length) {
		try {
			return await send<T>(method, path, body);
		} catch (err) {
			if (!(err instanceof ApiError && err.status === 0)) throw err;
		}
	}
	outbox.entries.push({ id: crypto.randomUUID(), method, path, body, createdAt: Date.now() });
	save();
	showToast(t('offline.queued'), 'info');
	return QUEUED;
}

let flushing: Promise<void> | null = null;

/** Send the queued changes, oldest first; stops at the first one that has to wait. */
export function flushOutbox(): Promise<void> {
	if (flushing) return flushing;
	flushing = (async () => {
		let sent = 0;
		let dropped = 0;
		while (outbox.entries.length) {
			const entry = outbox.entries[0];
			let status: number | 'network';
			try {
				const res = await apiFetchAuth(entry.path, {
					method: entry.method,
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(entry.body)
				});
				status = res.status;
			} catch (err) {
				if (!isNetworkError(err)) throw err;
				status = 'network';
			}
			const outcome = replayOutcome(status);
			if (outcome === 'retry' || outcome === 'signedOut') break;
			outbox.entries.shift();
			save();
			if (outcome === 'done') sent++;
			else dropped++;
		}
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
