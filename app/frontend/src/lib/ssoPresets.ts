import type { MessageKey } from './i18n/index';

/**
 * Starting points for the "add a provider" form on Admin → Single sign-on. A preset fills in what is the same
 * for everyone using that provider; the client ID and secret always come from the admin. Parts of the issuer
 * only the admin knows are written as `<placeholder>`: the form selects the first one for typing over, and
 * the server refuses to save until it is replaced (the issuer is fetched on save).
 */
export interface SsoPreset {
	key: string;
	/** The preset's button (product name, not translated). */
	title: string;
	/** Default label of the sign-in button ("Sign in with <name>"). */
	name: string;
	slug: string;
	issuer: string;
	scopes: string;
	/** Default of "link a first sign-in by verified email": on only where the provider's `email_verified` is reliable. */
	linkByEmail: boolean;
	/** Where to create the client at the provider. */
	help: MessageKey;
}

export const SSO_PRESETS: readonly SsoPreset[] = [
	{
		key: 'google',
		title: 'Google',
		name: 'Google',
		slug: 'google',
		issuer: 'https://accounts.google.com',
		scopes: 'openid email profile',
		linkByEmail: true,
		help: 'admin.sso.preset.help.google'
	},
	{
		key: 'entra',
		title: 'Microsoft Entra ID',
		name: 'Microsoft',
		slug: 'microsoft',
		issuer: 'https://login.microsoftonline.com/<tenant-id>/v2.0',
		scopes: 'openid email profile',
		linkByEmail: false,
		help: 'admin.sso.preset.help.entra'
	},
	{
		key: 'gitlab',
		title: 'GitLab',
		name: 'GitLab',
		slug: 'gitlab',
		issuer: 'https://gitlab.com',
		scopes: 'openid email profile',
		linkByEmail: true,
		help: 'admin.sso.preset.help.gitlab'
	},
	{
		key: 'okta',
		title: 'Okta',
		name: 'Okta',
		slug: 'okta',
		issuer: 'https://<your-okta-domain>',
		scopes: 'openid email profile',
		linkByEmail: true,
		help: 'admin.sso.preset.help.okta'
	},
	{
		key: 'auth0',
		title: 'Auth0',
		name: 'Auth0',
		slug: 'auth0',
		issuer: 'https://<tenant>.auth0.com/',
		scopes: 'openid email profile',
		linkByEmail: true,
		help: 'admin.sso.preset.help.auth0'
	},
	{
		key: 'keycloak',
		title: 'Keycloak',
		name: 'Keycloak',
		slug: 'keycloak',
		issuer: 'https://<host>/realms/<realm>',
		scopes: 'openid email profile',
		linkByEmail: true,
		help: 'admin.sso.preset.help.keycloak'
	},
	{
		key: 'authentik',
		title: 'Authentik',
		name: 'Authentik',
		slug: 'authentik',
		issuer: 'https://<host>/application/o/<app-slug>/',
		scopes: 'openid email profile',
		linkByEmail: false,
		help: 'admin.sso.preset.help.authentik'
	},
	{
		key: 'zitadel',
		title: 'Zitadel',
		name: 'Zitadel',
		slug: 'zitadel',
		issuer: 'https://<instance>.zitadel.cloud',
		scopes: 'openid email profile',
		linkByEmail: true,
		help: 'admin.sso.preset.help.zitadel'
	}
];

/** Where the first `<placeholder>` in an issuer is (to select it for typing over), or null when there is none. */
export function firstPlaceholder(issuer: string): { start: number; end: number } | null {
	const m = /<[^<>]+>/.exec(issuer);
	return m ? { start: m.index, end: m.index + m[0].length } : null;
}
