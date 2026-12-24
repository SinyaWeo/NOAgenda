import { MediaQuery } from 'svelte/reactivity';

const systemDark = new MediaQuery('(prefers-color-scheme: dark)');

/** Whether a theme choice means dark right now ("system" follows the computer, also while the app is open). */
export const showsDark = (theme: string | null | undefined): boolean =>
	theme === 'dark' || (theme === 'system' && systemDark.current);
