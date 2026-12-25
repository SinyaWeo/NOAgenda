import { API_BASE } from './api';

/**
 * Whether the API can be reached (`network.online`). False after the browser reports going offline or a
 * request to the API fails without an answer; true again once the browser is back online and an API request
 * gets an answer. `staleSince` is the oldest saved copy shown while offline (for the banner).
 */
export const network = $state<{ online: boolean; staleSince: number | null }>({
	online: true,
	staleSince: null
});

/**
 * How long a request may stay without any answer (or, once it has begun, without its next part) before it counts as "no
 * connection": a train or a hotel Wi-Fi is often connected and silent. Shorter while that is known already, so
 * every page does not wait for it again.
 */
const SILENCE_MS = 10_000;
const SILENCE_AGAIN_MS = 3_000;
export const silenceLimit = (): number => (network.online ? SILENCE_MS : SILENCE_AGAIN_MS);

/** The same kind of error as fetch() throws without a connection. */
export const noAnswer = () => new TypeError('No answer from the network');

/** `work`, or that error when it takes longer than `ms` (0: no limit); `stop` may then end it. */
export async function within<T>(ms: number, work: Promise<T>, stop?: (reason: Error) => void): Promise<T> {
	if (!ms) return work;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			const reason = noAnswer();
			reject(reason);
			stop?.(reason);
		}, ms);
	});
	try {
		return await Promise.race([work, limit]);
	} finally {
		clearTimeout(timer);
	}
}

/** fetch() that gives up when no answer has begun after `ms` (0: waits as long as it takes). */
export function fetchWithin(url: string, init: RequestInit, ms: number): Promise<Response> {
	if (!ms) return fetch(url, init);
	const controller = new AbortController();
	const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
	return within(ms, fetch(url, { ...init, signal }), (reason) => controller.abort(reason));
}

/** The text of an answer; the same error when it stops coming in the middle. */
export async function readWithin(res: Response): Promise<string> {
	if (!res.body) return '';
	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let text = '';
	for (;;) {
		const part = await within(SILENCE_MS, reader.read(), () => void reader.cancel().catch(() => undefined));
		if (part.done) return text + decoder.decode();
		text += decoder.decode(part.value, { stream: true });
	}
}

/** How often to check whether the API answers again while offline. */
const PROBE_MS = 30_000;
/**
 * Sooner right after the browser says it is back online: the first requests often still fail while the network settles.
 * Used up once per such event, so a server that answers only sometimes is not asked all the time.
 */
const SOON_MS = [500, 1_000, 2_000, 4_000, 8_000];

let backOnline: ((outdated: boolean) => void) | null = null;
/** Something could not be loaded while offline and had no saved copy. */
let missed = false;
let probe: ReturnType<typeof setTimeout> | null = null;
let soon: number[] = [];

function stopProbing(): void {
	if (probe !== null) clearTimeout(probe);
	probe = null;
}

/** Ask again after a while, until something answers. */
function probeLater(): void {
	if (probe !== null || typeof setTimeout === 'undefined') return;
	probe = setTimeout(async () => {
		probe = null;
		await ping();
		if (!network.online) probeLater();
	}, soon.shift() ?? PROBE_MS);
}

/** A request to the API failed without an answer. */
export function markOffline(): void {
	network.online = false;
	probeLater();
}

/** A request to the API got an answer. */
export function markOnline(): void {
	stopProbing();
	if (network.online) return;
	const outdated = missed || network.staleSince !== null;
	network.online = true;
	network.staleSince = null;
	missed = false;
	backOnline?.(outdated);
}

/** A saved copy from `savedAt` (ms) is shown instead of live data. */
export function markStale(savedAt: number): void {
	network.staleSince = network.staleSince === null ? savedAt : Math.min(network.staleSince, savedAt);
}

/** Something to show could not be loaded and no copy of it was saved. */
export function markMissed(): void {
	if (!network.online) missed = true;
}

/** True for the error fetch() throws when there is no answer at all (offline, DNS, server down). */
export function isNetworkError(e: unknown): boolean {
	return e instanceof TypeError;
}

async function ping(): Promise<void> {
	try {
		await fetchWithin(`${API_BASE}/info`, { cache: 'no-store' }, SILENCE_MS);
		markOnline();
	} catch {
		// still offline
	}
}

/**
 * Follow the browser's online/offline events. `onBackOnline` runs each time the API can be reached again
 * (send queued changes, reload the session), and is told whether the page may show saved copies (or gaps) from the
 * time without a connection. Returns the cleanup.
 */
export function watchNetwork(onBackOnline: (outdated: boolean) => void): () => void {
	backOnline = onBackOnline;
	if (!navigator.onLine) markOffline();
	const goOffline = () => markOffline();
	const askNow = async () => {
		stopProbing();
		soon = [...SOON_MS];
		await ping();
		if (!network.online) probeLater();
	};
	const goOnline = () => void askNow();
	window.addEventListener('offline', goOffline);
	window.addEventListener('online', goOnline);
	return () => {
		window.removeEventListener('offline', goOffline);
		window.removeEventListener('online', goOnline);
		backOnline = null;
	};
}
