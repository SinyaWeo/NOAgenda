import { confirmDialog } from './confirm.svelte';
import { t } from './i18n/index';
import { mayLeave } from './leave-guard.svelte';
import { outbox } from './outbox.svelte';

/** What the page shows for the only time (recovery codes, a new token) is lost by signing out: ask. Changes made offline and not sent yet are deleted at sign-out: ask first. True when signing out may go on. */
export async function maySignOut(): Promise<boolean> {
	if (!(await mayLeave())) return false;
	const pending = outbox.entries.length;
	return (
		!pending ||
		(await confirmDialog(t('offline.logoutConfirm', { count: pending }), {
			confirmLabel: t('offline.logoutAnyway')
		}))
	);
}
