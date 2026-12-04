import { API_INTERNAL_URL } from '$app/env/private';
import { buildManifest, DEFAULT_APP_NAME } from '#lib/pwa.js';
import type { RequestHandler } from './$types';

/** How long to wait for the API before falling back to the default name. */
const INFO_TIMEOUT_MS = 2000;

/** The admin-configured app name from the API's public `/info`, or the default when the API cannot say. */
async function instanceName(): Promise<string> {
	try {
		const res = await fetch(`${API_INTERNAL_URL}/info`, { signal: AbortSignal.timeout(INFO_TIMEOUT_MS) });
		if (!res.ok) return DEFAULT_APP_NAME;
		const info = (await res.json()) as { name?: unknown };
		return typeof info.name === 'string' && info.name.trim() ? info.name.trim() : DEFAULT_APP_NAME;
	} catch {
		return DEFAULT_APP_NAME;
	}
}

/** Web app manifest: makes the app installable under the instance's own name. */
export const GET: RequestHandler = async () =>
	new Response(JSON.stringify(buildManifest(await instanceName())), {
		headers: {
			'content-type': 'application/manifest+json',
			'cache-control': 'public, max-age=3600'
		}
	});
