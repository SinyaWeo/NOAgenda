/**
 * Service worker: makes the app start without a network.
 *
 * It caches only the app itself (hashed build files, static files and the last app page), never API data:
 * that is the page's job (`lib/offline-cache.ts`), so it can be tied to the signed-in user and cleared at
 * sign-out. Requests to other origins and to the API (`/api/...`) pass straight through.
 *
 * A new version waits until the page asks it to take over (`SKIP_WAITING`, sent from the "new version"
 * toast in `lib/pwa.svelte.ts`), so an open tab never runs a mix of old and new files.
 */
import { self } from '$app/service-worker';
import { assets, immutable } from '$app/manifest';
import { version } from '$app/env';
import { isOwnPage } from './shell';

const PREFIX = 'noa-shell-';
const CACHE = `${PREFIX}${version}`;
/** Cache key of the last app page (every app route boots from the same page, because ssr is off). */
const SHELL_KEY = '/__noa-shell';
/** Routes that are server-rendered with their own content: never used as the shell. */
const SSR_PAGES = new Set(['/terms', '/privacy']);
/** Served by the server on each request (the instance name can change). */
const DYNAMIC = new Set(['/manifest.webmanifest', '/service-worker.js']);

const precache = [...immutable, ...assets].map(({ path }) => new URL(path, self.location.href).pathname);
const precached = new Set(precache);

self.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);
			await cache.addAll(precache);
			// The page too, so the app opens without a connection right after the first visit or an update. Without it the
			// installation is still good: the next page that loads is kept.
			await fetch('/', { cache: 'no-store' })
				.then((res) => keepShell(res))
				.catch(() => undefined);
		})()
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys()) {
				if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
			}
			await self.clients.claim();
		})()
	);
});

self.addEventListener('message', (event) => {
	if ((event.data as { type?: string } | null)?.type === 'SKIP_WAITING') void self.skipWaiting();
});

/** Build files and static files: from the cache when there, else from the network. */
async function cacheFirst(request: Request): Promise<Response> {
	const cached = await caches.match(request, { cacheName: CACHE });
	return cached ?? fetch(request);
}

/** How long an app page may stay without an answer (a connection that is there but silent) before the shell opens. */
const PAGE_WAIT_MS = 4_000;

/**
 * App pages: from the network when it answers in time, keeping the latest good page of this version as the shell. Offline,
 * the shell is served for any route and the client-side router renders the right page. The cached page
 * keeps its headers, so its Content-Security-Policy nonce still matches its inline script.
 */
async function page(event: FetchEvent, pathname: string): Promise<Response> {
	const answer = fromNetwork(event, pathname);
	// These have their own content: the shell cannot stand in for them just because they are slow.
	if (SSR_PAGES.has(pathname)) return answer;
	const slow = new Promise<null>((resolve) => setTimeout(() => resolve(null), PAGE_WAIT_MS));
	return (await Promise.race([answer, slow])) ?? (await shell()) ?? answer;
}

/** Keep a page as the shell, unless it is something else or belongs to another version (deployed meanwhile). */
async function keepShell(res: Response): Promise<void> {
	const isHtml = res.headers.get('content-type')?.includes('text/html') ?? false;
	if (!res.ok || !isHtml || res.redirected || !isOwnPage(await res.clone().text(), precached)) return;
	const cache = await caches.open(CACHE);
	await cache.put(SHELL_KEY, res);
}

const shell = () => caches.match(SHELL_KEY, { cacheName: CACHE });

async function fromNetwork(event: FetchEvent, pathname: string): Promise<Response> {
	try {
		const res = await fetch(event.request);
		if (!SSR_PAGES.has(pathname)) event.waitUntil(keepShell(res.clone()).catch(() => undefined));
		return res;
	} catch (err) {
		const saved = await shell();
		if (saved) return saved;
		throw err;
	}
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	if (url.pathname.startsWith('/api/') || DYNAMIC.has(url.pathname)) return;

	if (request.mode === 'navigate') {
		event.respondWith(page(event, url.pathname.replace(/\/+$/, '') || '/'));
	} else if (precached.has(url.pathname)) {
		event.respondWith(cacheFirst(request));
	}
});
