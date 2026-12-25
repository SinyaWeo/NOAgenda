import { onMount } from 'svelte';
import { beforeNavigate, goto } from '$app/navigation';
import { authSession } from './auth.svelte';
import { confirmDialog } from './confirm.svelte';
import { t } from './i18n/index';

/** What is on the page now and would be lost for good by leaving it: each gives its question, or null. */
const guards = new Set<() => string | null>();
/** Leaving was agreed to: no other guard asks again on the way. */
let leaving = false;

/** Ask about whatever would be lost; true when leaving may go on. */
export async function mayLeave(): Promise<boolean> {
	for (const question of [...guards]) {
		const text = question();
		if (text && !(await confirmDialog(text, { confirmLabel: t('common.leave.confirm') }))) return false;
	}
	return true;
}

/**
 * For a component that shows something that cannot be shown again (recovery codes, a new token or link): while
 * `question` gives a text, following a link, going back and signing out ask it first, and closing the tab gets the
 * browser's own question. Call it while the component is set up.
 */
export function askBeforeLeaving(question: () => string | null): void {
	onMount(() => {
		guards.add(question);
		return () => guards.delete(question);
	});
	beforeNavigate(({ cancel, to, willUnload, from }) => {
		// Once the session has ended (signed out in another window) the page is gone already: on to the sign-in page.
		if (leaving || authSession.status === 'unauthenticated' || !question()) return;
		// The same page with another query or fragment keeps what it shows.
		if (!willUnload && to && to.url.pathname === from?.url.pathname) return;
		cancel();
		if (willUnload || !to) return; // the browser asks
		const { href } = to.url;
		void (async () => {
			if (!(await mayLeave())) return;
			leaving = true;
			await goto(href).finally(() => (leaving = false));
		})();
	});
}
