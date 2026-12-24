import { addDaysKey, dayOf, diffDaysKey, keyToDate, moveToDay, type DayKey } from '#lib/calendar.js';
import type { TaskDependency } from '#lib/dependencies.js';

/**
 * Gantt scheduling logic, kept free of the DOM so it can be tested. Everything works in calendar days
 * (DayKey, "2026-12-01"), those of timed dates in the user's profile zone, like the date fields and the calendar.
 *
 * A dependency A -> B means "B cannot start before A is finished": B has to start on a later day than A ends.
 */

/** The days a bar covers, both ends included. */
export interface Span {
	start: DayKey;
	end: DayKey;
}

export type DragMode = 'move' | 'start' | 'end';

interface Dated {
	id: number;
	startDate?: string | null;
	startHasTime?: boolean;
	dueDate?: string | null;
	dueHasTime?: boolean;
}

/** New dates for one task, as POST /tasks/schedule takes them. */
export interface DateChange {
	id: number;
	startDate: string | null;
	dueDate: string | null;
}

/** The days a task covers, or null when it has no dates (it is then not on the chart). */
export function spanOf(task: Dated, timeZone: string): Span | null {
	const start = task.startDate ? dayOf(task.startDate, task.startHasTime, timeZone) : null;
	const due = task.dueDate ? dayOf(task.dueDate, task.dueHasTime, timeZone) : null;
	const a = start ?? due;
	const b = due ?? start;
	if (!a || !b) return null;
	return a <= b ? { start: a, end: b } : { start: b, end: a };
}

/** A span after dragging by `days`: the whole bar, or one end (which never crosses the other). */
export function dragSpan(span: Span, days: number, mode: DragMode): Span {
	if (mode === 'move') return { start: addDaysKey(span.start, days), end: addDaysKey(span.end, days) };
	if (mode === 'start') {
		const start = addDaysKey(span.start, days);
		return { start: start > span.end ? span.end : start, end: span.end };
	}
	const end = addDaysKey(span.end, days);
	return { start: span.start, end: end < span.start ? span.start : end };
}

/** Moves a span so it starts on `start`, keeping its length. */
function startingOn(span: Span, start: DayKey): Span {
	return { start, end: addDaysKey(span.end, diffDaysKey(span.start, start)) };
}

/**
 * The task's dates for a new span. Existing dates keep their time of day; a date the task did not have
 * yet (stretching a task that only had a due date) is a whole day.
 */
export function datesFor(task: Dated, span: Span, timeZone: string): DateChange {
	const newStart = (key: DayKey) =>
		(task.startDate
			? moveToDay(task.startDate, task.startHasTime, key, timeZone)
			: keyToDate(key)
		).toISOString();
	const newDue = (key: DayKey) =>
		(task.dueDate ? moveToDay(task.dueDate, task.dueHasTime, key, timeZone) : keyToDate(key)).toISOString();
	const oneDay = span.start === span.end;
	if (task.startDate && task.dueDate) {
		return { id: task.id, startDate: newStart(span.start), dueDate: newDue(span.end) };
	}
	if (task.dueDate) {
		return {
			id: task.id,
			startDate: oneDay ? null : newStart(span.start),
			dueDate: newDue(span.end)
		};
	}
	return {
		id: task.id,
		startDate: newStart(span.start),
		dueDate: oneDay ? null : newDue(span.end)
	};
}

export interface CascadeResult {
	/** New spans of every task that moves (the changed ones and the dependents pushed by them). */
	moved: Map<number, Span>;
	/** Dependents that would have to move but cannot (not editable, or the task being dragged itself). */
	blocked: number[];
}

/**
 * Push dependents out of the way: whenever A -> B and B starts on or before the day A ends, B moves to
 * start the day after A ends (keeping its length), and so on down the chain. Tasks without a span are
 * not on the chart and are left alone. Safe on data that loops.
 */
export function cascade(
	spans: ReadonlyMap<number, Span>,
	dependencies: readonly TaskDependency[],
	changed: ReadonlyMap<number, Span>,
	editable: ReadonlySet<number>
): CascadeResult {
	const moved = new Map(changed);
	const blocked = new Set<number>();
	const out = new Map<number, number[]>();
	for (const d of dependencies) out.set(d.fromId, [...(out.get(d.fromId) ?? []), d.toId]);
	const queue = [...changed.keys()];
	for (let guard = 0; queue.length && guard < 10000; guard++) {
		const a = queue.shift() as number;
		const sa = moved.get(a) ?? spans.get(a);
		if (!sa) continue;
		for (const b of out.get(a) ?? []) {
			const sb = moved.get(b) ?? spans.get(b);
			if (!sb || sb.start > sa.end) continue;
			if (!editable.has(b) || changed.has(b)) {
				blocked.add(b);
				continue;
			}
			moved.set(b, startingOn(sb, addDaysKey(sa.end, 1)));
			queue.push(b);
		}
	}
	return { moved, blocked: [...blocked] };
}

/** True when B starts on or before the day A ends (the arrow is drawn in red). */
export function violated(from: Span, to: Span): boolean {
	return to.start <= from.end;
}
