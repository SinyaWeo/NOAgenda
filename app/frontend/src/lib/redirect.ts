/** Stands for this site when an address is read. */
const HERE = 'https://here.invalid';

/**
 * Where to go after signing in: only ever a page on this site (never an external URL, a protocol-relative
 * one, or the sign-in pages themselves). Anything else goes to the dashboard.
 */
export function safeRedirect(target: string | null | undefined): string {
	if (!target?.startsWith('/') || !URL.canParse(target, HERE)) return '/dashboard';
	// Read it the way the browser will: it drops tabs and line breaks and takes "\\" for "/".
	const url = new URL(target, HERE);
	if (url.origin !== HERE || url.pathname.startsWith('//') || url.pathname.startsWith('/user/login'))
		return '/dashboard';
	return url.pathname + url.search + url.hash;
}
