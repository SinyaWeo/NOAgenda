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

/** Most days a chart covers (three years). Every day is drawn, so one mistyped year would make it unusable. */
export const MAX_CHART_DAYS = 1096;

export interface ChartRange {
	/** The first and last day drawn, both included. */
	from: DayKey;
	to: DayKey;
	/** Is this bar (at least partly) between them? One that is not is listed next to the chart. */
	shows: (span: Span) => boolean;
}

/**
 * The days a chart shows: all the bars and today, with a margin. Where that would be more than `MAX_CHART_DAYS`,
 * only the time around the middle one of the tasks, so a few far dates stay outside and not most of the tasks.
 */
export function chartRange(spans: readonly Span[], today: DayKey): ChartRange {
	const BEFORE = 7;
	const AFTER = 14;
	const around = (list: readonly Span[], days: readonly DayKey[]) => {
		let min = days[0] ?? list[0].start;
		let max = min;
		for (const d of [...days, ...list.flatMap((s) => [s.start, s.end])]) {
			if (d < min) min = d;
			if (d > max) max = d;
		}
		return { min, max };
	};
	const whole = around(spans, [today]);
	if (diffDaysKey(whole.min, whole.max) + 1 + BEFORE + AFTER <= MAX_CHART_DAYS) {
		return { from: addDaysKey(whole.min, -BEFORE), to: addDaysKey(whole.max, AFTER), shows: () => true };
	}
	const starts = spans.map((s) => s.start).sort();
	const middle = starts[Math.floor((starts.length - 1) / 2)];
	const half = Math.floor((MAX_CHART_DAYS - BEFORE - AFTER - 1) / 2);
	const first = addDaysKey(middle, -half);
	const last = addDaysKey(middle, half);
	const shows = (s: Span) => s.start <= last && s.end >= first;
	const inside = around(spans.filter(shows), today >= first && today <= last ? [today] : []);
	return {
		from: addDaysKey(inside.min < first ? first : inside.min, -BEFORE),
		to: addDaysKey(inside.max > last ? last : inside.max, AFTER),
		shows
	};
}

/**
 * The dependencies that are not part of a circle. The server refuses circles today, but older data may hold them, and
 * tasks in one would push each other further and further away: no dates can satisfy it.
 * Two tasks are in one circle when each can be reached from the other (Kosaraju's algorithm, without recursion).
 */
export function withoutCircles(dependencies: readonly TaskDependency[]): TaskDependency[] {
	const next = new Map<number, number[]>();
	const before = new Map<number, number[]>();
	const add = (map: Map<number, number[]>, from: number, to: number) => {
		const list = map.get(from);
		if (list) list.push(to);
		else map.set(from, [to]);
	};
	for (const d of dependencies) {
		add(next, d.fromId, d.toId);
		add(before, d.toId, d.fromId);
	}

	// Every task after all that can be reached from it, except those in a circle with it.
	const finished: number[] = [];
	const seen = new Set<number>();
	for (const root of next.keys()) {
		if (seen.has(root)) continue;
		seen.add(root);
		const path = [{ id: root, at: 0 }];
		while (path.length) {
			const step = path[path.length - 1];
			const to = next.get(step.id)?.[step.at++];
			if (to === undefined) {
				finished.push(step.id);
				path.pop();
			} else if (!seen.has(to)) {
				seen.add(to);
				path.push({ id: to, at: 0 });
			}
		}
	}

	// Backwards from the last one: whatever is found and has no group yet is in a circle with it.
	const group = new Map<number, number>();
	for (const root of finished.reverse()) {
		if (group.has(root)) continue;
		group.set(root, root);
		const open = [root];
		while (open.length) {
			for (const id of before.get(open.pop() as number) ?? []) {
				if (group.has(id)) continue;
				group.set(id, root);
				open.push(id);
			}
		}
	}
	return dependencies.filter((d) => group.get(d.fromId) !== group.get(d.toId));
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
 * not on the chart and are left alone. Neither do dependencies that form a circle push anything (`withoutCircles`).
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
	for (const d of withoutCircles(dependencies)) out.set(d.fromId, [...(out.get(d.fromId) ?? []), d.toId]);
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
