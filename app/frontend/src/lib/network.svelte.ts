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

/** How often to check whether the API answers again while offline. */
const PROBE_MS = 30_000;

let backOnline: ((outdated: boolean) => void) | null = null;
/** Something could not be loaded while offline and had no saved copy. */
let missed = false;
let probe: ReturnType<typeof setInterval> | null = null;

/** A request to the API failed without an answer. */
export function markOffline(): void {
	network.online = false;
	if (probe === null && typeof setInterval !== 'undefined') probe = setInterval(() => void ping(), PROBE_MS);
}

/** A request to the API got an answer. */
export function markOnline(): void {
	if (probe !== null) {
		clearInterval(probe);
		probe = null;
	}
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
		await fetch(`${API_BASE}/info`, { cache: 'no-store' });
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
	const goOnline = () => void ping();
	window.addEventListener('offline', goOffline);
	window.addEventListener('online', goOnline);
	return () => {
		window.removeEventListener('offline', goOffline);
		window.removeEventListener('online', goOnline);
		backOnline = null;
	};
}
