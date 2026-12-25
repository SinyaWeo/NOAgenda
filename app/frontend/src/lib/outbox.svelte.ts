import { ApiError, apiFetchAuth, apiSendAuth, signOutPending } from './api';
import { t } from './i18n/translate';
import { needsMfaEnrollment } from './mfa.svelte';
import { isNetworkError, network, silenceLimit } from './network.svelte';
import {
	isQueueable,
	newKey,
	parseOutbox,
	parseTexts,
	replayOutcome,
	withEntry,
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
 * A change is on this device before it is sent the first time (`holdWhileSending`) and leaves with its answer. It belongs
 * to the account that made it: it is never sent or queued as another one's, and signing out deletes it.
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
/** One key per change being sent right now (`<user>.<change>`), so its text is on this device whatever happens. */
const SENDING_PREFIX = 'noa.outboxSending.';
/** How long to wait before sending again when the server answers that it cannot right now. */
const RETRY_MS = 30_000;
let userId: number | null = null;
/** The error status of a session that has ended. */
const SIGNED_OUT = 401;
let retry: ReturnType<typeof setTimeout> | null = null;

/** Store a list under an account's key (nothing when empty); false when the browser's storage is full or blocked. */
function store(prefix: string, list: readonly unknown[], owner = userId): boolean {
	if (owner === null) return false;
	try {
		if (list.length) localStorage.setItem(prefix + owner, JSON.stringify(list));
		else localStorage.removeItem(prefix + owner);
		return true;
	} catch {
		return false;
	}
}

const stored = (prefix: string, owner = userId): string | null =>
	owner === null || typeof localStorage === 'undefined' ? null : localStorage.getItem(prefix + owner);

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
	return storedKeys(STORAGE_PREFIX).reduce(
		(sum, key) => sum + parseOutbox(localStorage.getItem(key)).length,
		storedKeys(SENDING_PREFIX).length
	);
}

/** This account's changes in this window that no answer has confirmed yet: those that wait and those being sent. */
export const unconfirmed = (): number =>
	outbox.entries.length + [...sending.values()].filter((owner) => owner === userId).length;

function storedKeys(prefix: string): string[] {
	if (typeof localStorage === 'undefined') return [];
	return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(
		(key): key is string => key?.startsWith(prefix) ?? false
	);
}

/** Load the queue of the signed-in account (null: nobody, empty queue). */
export function loadOutbox(id: number | null): void {
	userId = id;
	outbox.stuck = false;
	syncOutbox();
	syncRefused();
	if (id !== null) void adoptUnfinished(id);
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
function exclusive<T>(fn: () => Promise<T>, owner = userId): Promise<T> {
	if (typeof navigator === 'undefined' || !navigator.locks) return fn();
	return navigator.locks.request(`noa-outbox-${owner}`, fn);
}

/** The changes this window is sending itself, with the account each belongs to. */
const sending = new Map<string, number>();
/** Those among them whose author has signed out here. */
const forgotten = new Set<string>();
/** The last change under way to each item, so that a later one does not overtake it (`takeTurn`). */
const turns = new Map<string, Promise<void>>();
let lastCreated = 0;

/** Signing out: what is being sent right now must not be kept or sent again. */
export function forgetSending(): void {
	for (const [id, owner] of sending) if (owner === userId) forgotten.add(id);
}

/**
 * Wait until this window's earlier changes to the same item have an answer or a place in the queue: a tick that got no
 * answer would be sent again after the later one that took it back. Returns what lets the next one go.
 */
async function takeTurn(path: string): Promise<() => void> {
	const before = turns.get(path);
	let end: () => void = () => undefined;
	const mine = new Promise<void>((resolve) => (end = resolve));
	turns.set(path, mine);
	await before;
	return () => {
		if (turns.get(path) === mine) turns.delete(path);
		end();
	};
}

const sendingKey = (owner: number, id: string) => `${SENDING_PREFIX}${owner}.${id}`;
const sendingLock = (id: string) => `noa-outbox-sending-${id}`;

/**
 * Keep a change on this device while it is being sent: closing the window during a request that gets no answer must
 * not lose it. Held by a lock, so another window can tell it from one whose window is gone (`adoptUnfinished`).
 * Returns what ends that; null when it could not be kept (no room in the browser's storage): it is sent all the same.
 */
function holdWhileSending(entry: OutboxEntry): (() => void) | null {
	if (userId === null || typeof localStorage === 'undefined') return null;
	const key = sendingKey(userId, entry.id);
	try {
		localStorage.setItem(key, JSON.stringify(entry));
	} catch {
		return null;
	}
	sending.set(entry.id, userId);
	let release: () => void = () => undefined;
	const done = new Promise<void>((resolve) => (release = resolve));
	if (typeof navigator !== 'undefined' && navigator.locks)
		void navigator.locks.request(sendingLock(entry.id), () => done);
	return () => {
		localStorage.removeItem(key);
		sending.delete(entry.id);
		release();
	};
}

/** Changes a window was sending when it was closed: put them in the queue. The server may have some; their key tells it. */
async function adoptUnfinished(id: number): Promise<void> {
	const found = storedKeys(`${SENDING_PREFIX}${id}.`)
		.flatMap((key) => parseOutbox(`[${localStorage.getItem(key) ?? ''}]`).map((entry) => ({ key, entry })))
		.sort((a, b) => a.entry.createdAt - b.entry.createdAt);
	let adopted = false;
	for (const { key, entry } of found) {
		if (sending.has(entry.id)) continue;
		const take = () =>
			exclusive(async () => {
				// Finished meanwhile, or another account signed in.
				if (userId !== id || localStorage.getItem(key) === null) return;
				syncOutbox();
				const known = outbox.entries.some((e) => e.id === entry.id);
				if (!known && !store(STORAGE_PREFIX, withEntry(outbox.entries, entry))) return;
				localStorage.removeItem(key);
				syncOutbox();
				adopted = true;
			});
		if (typeof navigator === 'undefined' || !navigator.locks) await take();
		else
			await navigator.locks.request(sendingLock(entry.id), { ifAvailable: true }, async (lock) => {
				if (lock) await take();
			});
	}
	if (adopted && network.online) await flushOutbox();
}

/** Answer of `apiWriteQueued` when the change was queued instead of sent. */
export const QUEUED = Object.freeze({ queued: true as const });
export type Queued = typeof QUEUED;

export const isQueued = (v: unknown): v is Queued => v === QUEUED;

/** The request headers of a change: creations carry their key, so a repeat cannot create twice. */
const headersFor = (method: QueueMethod, key: string): Record<string, string> =>
	method === 'POST' ? { 'Idempotency-Key': key } : {};

/** A change that is already kept on this device, and is sent by `send` or forgotten by `drop`. */
export interface PreparedWrite<T> {
	send: () => Promise<T | Queued>;
	drop: () => void;
}

/**
 * Send a change that may wait for a connection (see `outbox.ts`): online it is sent as usual and its answer
 * returned; without a connection, or when no answer comes, it is queued and `QUEUED` is returned. Changes queued
 * earlier are sent first, so the order is kept. When the browser cannot store it, it fails like any other change
 * without a connection, so the caller keeps what the user typed. When the session turns out to have ended, it is queued
 * for the same account's next sign-in. After a sign-out it is given up and never settles: the page that asked is gone.
 */
export const apiWriteQueued = <T>(method: QueueMethod, path: string, body: unknown): Promise<T | Queued> =>
	prepareWrite<T>(method, path, body).send();

/**
 * The same in two steps, for several changes sent one after another: prepare them all first, so that those whose turn
 * has not come yet are not lost either when the window is closed.
 */
export function prepareWrite<T>(method: QueueMethod, path: string, body: unknown): PreparedWrite<T> {
	// The same key for the first try and every repeat: if the first try reached the server but its answer
	// was lost, the queued copy then returns that result instead of creating another.
	const id = newKey();
	lastCreated = Math.max(Date.now(), lastCreated + 1); // keeps their order
	const entry: OutboxEntry = { id, method, path, body, createdAt: lastCreated };
	const headers = headersFor(method, id);
	const owner = userId;
	if (owner === null || !isQueueable(method, path, body))
		return { send: () => apiSendAuth<T>(method, path, body, headers), drop: () => undefined };
	const release = holdWhileSending(entry);
	const drop = () => release?.();
	/**
	 * Signing out, here or in another window, deletes what is kept on the device; a session that ended leaves it.
	 * (Without Web Locks another window may have taken it over, which looks the same.)
	 */
	const givenUp = () =>
		forgotten.has(id) ||
		signOutPending() ||
		(release && navigator.locks
			? localStorage.getItem(sendingKey(owner, id)) === null
			: userId !== owner && userId !== null);
	let next: () => void = () => undefined;
	const leave = () => {
		drop();
		forgotten.delete(id);
		next();
	};
	const never = () => {
		leave();
		return new Promise<never>(() => undefined);
	};
	const send = async (): Promise<T | Queued> => {
		let ended = false;
		try {
			// Each creation is a thing of its own; only changes to the same item have an order.
			if (method !== 'POST') next = await takeTurn(path);
			if (givenUp()) return await never();
			syncOutbox();
			if (network.online && outbox.entries.length) await flushOutbox();
			// Nothing waiting: just try (offline, fetch fails at once). Else queue behind the earlier changes.
			if (userId === owner && !outbox.entries.length) {
				try {
					return await apiSendAuth<T>(method, path, body, headers);
				} catch (err) {
					if (givenUp()) return await never();
					if (!(err instanceof ApiError && (err.status === 0 || err.status === SIGNED_OUT))) throw err;
					ended = err.status === SIGNED_OUT;
				}
			}
			const queued = await exclusive(async () => {
				if (givenUp()) return false;
				const entries = withEntry(parseOutbox(stored(STORAGE_PREFIX, owner)), entry);
				if (!store(STORAGE_PREFIX, entries, owner)) throw new ApiError(t('offline.storageFull'), 0);
				if (userId === owner) outbox.entries = entries;
				return true;
			}, owner);
			if (!queued) return await never();
			// After the end of a session the sign-in page says that something waits.
			if (!ended && userId === owner) showToast(t('offline.queued'), 'info');
			return QUEUED;
		} finally {
			leave();
		}
	};
	return { send, drop };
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
						body: JSON.stringify(entry.body),
						giveUpAfter: silenceLimit()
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
