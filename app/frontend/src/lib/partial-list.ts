/**
 * Long lists are drawn in parts: thousands of rows at once freeze the page. A view keeps a `$state` limit starting at
 * `LIST_START`, draws that many and puts `ShowMore.svelte` below, which doubles it.
 */
export const LIST_START = 200;
/** The same for one Kanban column (several stand next to each other). */
export const COLUMN_START = 100;

/** The first `limit` tasks of consecutive groups; a group nothing is left for is dropped. */
export function takeFromGroups<T, G extends { tasks: T[] }>(groups: readonly G[], limit: number): G[] {
	const out: G[] = [];
	let left = limit;
	for (const g of groups) {
		if (left <= 0) break;
		out.push(g.tasks.length <= left ? g : { ...g, tasks: g.tasks.slice(0, left) });
		left -= g.tasks.length;
	}
	return out;
}
