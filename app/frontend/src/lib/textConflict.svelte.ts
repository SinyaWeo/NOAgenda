import { ApiError } from './api';

/** Which text stays; null: neither yet, the person goes on editing. */
export type TextChoice = 'mine' | 'theirs' | null;

export interface TextConflict {
	mine: string;
	theirs: string;
	resolve: (choice: TextChoice) => void;
}

/** The dialog currently waiting for an answer (rendered once by `TextConflictDialog.svelte`). */
export const pendingConflict = $state<{ current: TextConflict | null }>({ current: null });

function ask(mine: string, theirs: string): Promise<TextChoice> {
	return new Promise((resolve) => {
		pendingConflict.current?.resolve(null);
		pendingConflict.current = { mine, theirs, resolve };
	});
}

/** Close the open dialog without a choice: it belongs to the page the user just left. */
export function cancelConflict(): void {
	pendingConflict.current?.resolve(null);
	pendingConflict.current = null;
}

export type TextSave =
	/** Saved, or the other person's text was kept: then `theirs` is what there is now. */
	| { done: true; theirs?: string }
	/** Not saved; `seen` is the text the person has seen and goes on editing against. */
	| { done: false; seen: string; version?: number };

/**
 * Save a text that somebody else may have changed since the editing started from `was`: `save` sends both. When the
 * server says it has changed (`TEXT_CHANGED`), the person sees the two texts and chooses. Other errors are thrown.
 * A document is told apart by its version instead: `save` then gets the one of the text chosen against.
 */
export async function saveText(
	mine: string,
	was: string,
	save: (descriptionWas: string, version?: number) => Promise<unknown>
): Promise<TextSave> {
	let version: number | undefined;
	for (let base = was; ;) {
		try {
			await save(base, version);
			return { done: true };
		} catch (e: unknown) {
			if (!(e instanceof ApiError) || e.code !== 'TEXT_CHANGED' || e.current === undefined) throw e;
			const choice = await ask(mine, e.current);
			if (choice === 'theirs') return { done: true, theirs: e.current };
			if (choice === null) return { done: false, seen: e.current, version: e.version };
			base = e.current;
			version = e.version;
		}
	}
}
