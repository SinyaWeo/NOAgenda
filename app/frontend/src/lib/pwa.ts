/** Web app manifest (installable app). Served by `routes/manifest.webmanifest/+server.ts`. */

/** The app's name until an admin sets another one (also used when the API cannot be asked). */
export const DEFAULT_APP_NAME = 'NOAgenda';

export const THEME_COLOR = '#0369a1';
export const BACKGROUND_COLOR = '#f9fafb';

/** Longest `short_name` that home screens show without cutting it. */
const SHORT_NAME_MAX = 12;

export interface ManifestIcon {
	src: string;
	sizes: string;
	type: string;
	purpose?: 'any' | 'maskable';
}

export interface WebAppManifest {
	id: string;
	name: string;
	short_name: string;
	description: string;
	start_url: string;
	scope: string;
	display: 'standalone';
	theme_color: string;
	background_color: string;
	icons: ManifestIcon[];
}

/** A home-screen label: the name itself when short enough, else its first word, else the name cut. */
export function shortName(name: string): string {
	const trimmed = name.trim();
	if (trimmed.length <= SHORT_NAME_MAX) return trimmed;
	const first = trimmed.split(/\s+/)[0];
	return first.length <= SHORT_NAME_MAX ? first : trimmed.slice(0, SHORT_NAME_MAX).trimEnd();
}

/** The manifest for an instance called `name` (the admin-configured app name). */
export function buildManifest(name: string): WebAppManifest {
	return {
		id: '/',
		name,
		short_name: shortName(name),
		description: 'Projects, tasks and teams in one place.',
		start_url: '/dashboard',
		scope: '/',
		display: 'standalone',
		theme_color: THEME_COLOR,
		background_color: BACKGROUND_COLOR,
		icons: [
			{ src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
			{ src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
			{ src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
		]
	};
}
