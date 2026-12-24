import { dev } from '$app/env';
import { t } from './i18n/translate';
import { showToast } from './toast.svelte';

/** The user chose "Reload" in this window. */
let asked = false;

/** Ask a waiting service worker to take over; this window reloads once it has (see `registerServiceWorker`). */
function activate(worker: ServiceWorker): void {
	asked = true;
	worker.postMessage({ type: 'SKIP_WAITING' });
}

/** Offer a waiting new version once: "A new version is ready. [Reload]". */
function offerUpdate(worker: ServiceWorker): void {
	showToast(t('offline.updateReady'), 'info', 30_000, {
		label: t('offline.reload'),
		run: () => activate(worker)
	});
}

/**
 * Register the service worker (src/service-worker), which lets the app start offline. Not in development:
 * there it would keep serving stale files between edits. A new version waits until the user reloads.
 */
export async function registerServiceWorker(): Promise<void> {
	if (dev || !('serviceWorker' in navigator)) return;
	try {
		const hadController = navigator.serviceWorker.controller !== null;
		const registration = await navigator.serviceWorker.register('/service-worker.js', { type: 'module' });

		// The new worker took over after "Reload": load the page again so it runs the new files.
		// Not on the first install, which takes over a page that already runs the current files. The other windows
		// only say so: they may hold text that is not saved yet.
		let reloading = false;
		navigator.serviceWorker.addEventListener('controllerchange', () => {
			if (!hadController || reloading) return;
			reloading = true;
			if (asked) window.location.reload();
			else
				showToast(t('offline.updatedElsewhere'), 'info', 10 * 60_000, {
					label: t('offline.reload'),
					run: () => window.location.reload()
				});
		});

		if (registration.waiting && hadController) offerUpdate(registration.waiting);
		registration.addEventListener('updatefound', () => {
			const worker = registration.installing;
			worker?.addEventListener('statechange', () => {
				if (worker.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(worker);
			});
		});
	} catch (err) {
		// The app works without it, just not offline.
		console.warn('Service worker registration failed:', err);
	}
}
