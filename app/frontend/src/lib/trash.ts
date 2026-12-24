import { apiGetAuth } from './api';

/** Entries the API gives at a time (TRASH_PAGE in the backend): a shorter answer is the last page. */
export const TRASH_PAGE = 200;

export interface TrashPart<T> {
	items: T[];
	/** There are older ones. */
	more: boolean;
}

/** The newest `pages` pages of a trash. */
export async function readTrash<T extends { id: number; deletedAt: string }>(
	path: string,
	pages: number
): Promise<TrashPart<T>> {
	const items: T[] = [];
	for (let next = path, page = 1; ; page++) {
		const rows = await apiGetAuth<T[]>(next);
		items.push(...rows);
		if (rows.length < TRASH_PAGE) return { items, more: false };
		if (page >= pages) return { items, more: true };
		const last = rows[rows.length - 1];
		next = `${path}?before=${encodeURIComponent(last.deletedAt)}&beforeId=${last.id}`;
	}
}

/**
 * Two of them as one list, newest first. What is older than the end of an unfinished one waits for the next page, or
 * entries would later appear in the middle of the list.
 */
export function mergeTrash<T extends { deletedAt: string }>(...parts: TrashPart<T>[]): TrashPart<T> {
	const ends = parts.filter((p) => p.more).map((p) => p.items[p.items.length - 1].deletedAt);
	const from = ends.sort()[ends.length - 1] ?? '';
	const items = parts
		.flatMap((p) => p.items)
		.filter((i) => i.deletedAt >= from)
		.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
	return { items, more: ends.length > 0 };
}
