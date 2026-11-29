import { API_BASE } from '#lib/api.js';

/**
 * The address a calendar app subscribes to. `API_BASE` may be relative ("/api" behind the production
 * proxy), so it is resolved against the page's origin: calendar apps need an absolute URL.
 */
export function feedUrl(rawToken: string, origin: string, apiBase: string = API_BASE): string {
	const base = new URL(apiBase.replace(/\/+$/, '') + '/', origin);
	return new URL(`calendar/${encodeURIComponent(rawToken)}.ics`, base).href;
}

/** The same address with the webcal: scheme, which opens the subscription dialog of the calendar app. */
export function webcalUrl(httpUrl: string): string {
	return httpUrl.replace(/^https?:/, 'webcal:');
}
