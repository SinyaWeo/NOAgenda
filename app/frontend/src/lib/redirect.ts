/**
 * Where to go after signing in: only ever a page on this site (never an external URL, a protocol-relative
 * one, or the sign-in pages themselves). Anything else goes to the dashboard.
 */
export function safeRedirect(target: string | null | undefined): string {
	if (!target || !target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\'))
		return '/dashboard';
	if (target.startsWith('/user/login')) return '/dashboard';
	return target;
}
