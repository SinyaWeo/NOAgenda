import { tick } from 'svelte';

/**
 * After a change made with a select or a checkbox was saved, or refused: show what the item really has now. Setting
 * the same value again changes nothing on the page by itself, so without this a refused change stays on the screen, and
 * so does "done" on a repeating task that has started its next cycle. `saved` is read once the work is over.
 */
export async function showSaved(
	control: HTMLSelectElement | HTMLInputElement,
	work: void | Promise<unknown>,
	saved: () => string | boolean
): Promise<void> {
	try {
		await work;
	} finally {
		await tick();
		const value = saved();
		if (typeof value === 'string') control.value = value;
		else if ('checked' in control) control.checked = value;
	}
}
