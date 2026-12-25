import { askBeforeLeaving } from './leave-guard.svelte';
import { t } from './i18n/index';

export interface OnceShownItem {
	/** Id of the token or link, to take it away once that is deleted. */
	id: number;
	title: string;
	value: string;
	copied: boolean;
}

/**
 * The secrets a page has just been given and shows once. A new one never pushes out the one before, and leaving the
 * page asks while one of them has not been copied. Call it while the component is set up.
 */
export function onceShown() {
	let items = $state<OnceShownItem[]>([]);
	const question = () => (items.some((i) => !i.copied) ? t('common.leave.notCopied') : null);
	askBeforeLeaving(question);
	return {
		get items() {
			return items;
		},
		/** What to ask before these go away, or null. */
		question,
		add(item: Omit<OnceShownItem, 'copied'>) {
			items = [{ ...item, copied: false }, ...items];
		},
		copied(id: number) {
			items = items.map((i) => (i.id === id ? { ...i, copied: true } : i));
		},
		remove(id: number) {
			items = items.filter((i) => i.id !== id);
		}
	};
}
