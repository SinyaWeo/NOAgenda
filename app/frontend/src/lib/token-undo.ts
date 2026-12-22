import type { UndoResultItem } from '#lib/types-misc.js';

/** How far back to undo an API token's changes. `all`: as far as the activity log goes. */
export const UNDO_PERIODS = ['hour', 'day', 'week', 'month', 'all'] as const;
export type UndoPeriod = (typeof UNDO_PERIODS)[number];

const HOUR = 60 * 60;
/** Seconds back from now; null: everything in the log. */
const SPAN: Record<UndoPeriod, number | null> = {
	hour: HOUR,
	day: 24 * HOUR,
	week: 7 * 24 * HOUR,
	month: 30 * 24 * HOUR,
	all: null
};

/**
 * The query of `GET /tokens/:id/undo` for a period: a span in seconds (the server measures it by the clock that
 * dated the changes), or nothing for all of them.
 */
export function undoQuery(period: UndoPeriod): string {
	const span = SPAN[period];
	return span === null ? '' : `?within=${span}`;
}

/** How many changes were undone, left, refused, or not tried because the server asked to slow down. */
export function undoSummary(items: UndoResultItem[]): {
	done: number;
	skipped: number;
	failed: number;
	stopped: number;
} {
	const count = (status: UndoResultItem['status']) => items.filter((i) => i.status === status).length;
	return { done: count('done'), skipped: count('skip'), failed: count('failed'), stopped: count('stopped') };
}
