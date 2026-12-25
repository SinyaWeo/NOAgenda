import { apiFetch } from './api';
import type { SsoProvider } from './types-misc';

/**
 * The instance runs in single-user mode: no teams, no sharing, no assignees or user pickers (see the
 * admin settings). `singleUserMode.current`; false until `/auth/config` answers; the backend refuses those routes either way.
 */
export const singleUserMode = $state<{ current: boolean }>({ current: false });

/** The public demo (`DEMO_MODE=true`): shared accounts, so account-security changes are off. `demoMode.current`. */
export const demoMode = $state<{ current: boolean }>({ current: false });

/** Owners may publish a project or task by a public read-only link (an admin can turn it off). `publicShareLinks.current`. */
export const publicShareLinks = $state<{ current: boolean }>({ current: true });

/** AI agents may connect over MCP (an admin can turn it off; always off on the demo). `mcpServer.current`. */
export const mcpServer = $state<{ current: boolean }>({ current: false });

/** Identity providers people can sign in with (single sign-on); empty while it is off. `ssoProviders.current`. */
export const ssoProviders = $state<{ current: SsoProvider[] }>({ current: [] });

/** Days between asking for the deletion of an account and the deletion; null until known. `deletionGraceDays.current`. */
export const deletionGraceDays = $state<{ current: number | null }>({ current: null });

/** False when the server sends no email, so nobody can get a reset link. `mailEnabled.current`; null until known. */
export const mailEnabled = $state<{ current: boolean | null }>({ current: null });

/** The settings above are the server's, not only their defaults. */
export const appConfigLoaded = $state<{ current: boolean }>({ current: false });

/** Load the public instance settings the whole app needs. Failure keeps the defaults. */
export async function loadAppConfig(): Promise<void> {
	try {
		const res = await apiFetch('/auth/config');
		if (!res.ok) return;
		const cfg: {
			singleUserMode?: boolean;
			demoMode?: boolean;
			publicShareLinks?: boolean;
			mcpEnabled?: boolean;
			ssoProviders?: SsoProvider[];
			deletionGraceDays?: number;
			mailEnabled?: boolean;
		} = await res.json();
		singleUserMode.current = cfg.singleUserMode === true;
		demoMode.current = cfg.demoMode === true;
		publicShareLinks.current = cfg.publicShareLinks !== false;
		mcpServer.current = cfg.mcpEnabled === true;
		deletionGraceDays.current = cfg.deletionGraceDays ?? null;
		ssoProviders.current = Array.isArray(cfg.ssoProviders) ? cfg.ssoProviders : [];
		mailEnabled.current = cfg.mailEnabled ?? null;
		appConfigLoaded.current = true;
	} catch {
		// keep the defaults
	}
}

const MULTI_USER_PAGES = [
	/^\/teams(\/|$)/,
	/^\/admin\/teams(\/|$)/,
	/^\/projects\/[^/]+\/settings\/share(\/|$)/
];

/** Pages that only make sense with other people (teams, sharing): redirected away in single-user mode. */
export function isMultiUserPage(path: string): boolean {
	return MULTI_USER_PAGES.some((re) => re.test(path));
}
