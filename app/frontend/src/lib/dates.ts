import { dayBounds, dayKey, dayKeyOf, noonOn, timeOfDay, timeOn } from '#lib/calendar.js';
import { fmt } from '#lib/i18n/index.js';
import type { ProjectDeadline, Task } from '#lib/types.js';

/**
 * Date-only form fields ("2026-11-16") <-> the ISO timestamps the API stores.
 *
 * A picked day is stored as noon of that day in the user's profile zone (`userTimeZone()`), and read back
 * in the same zone. The backend works out repeat dates ("same weekday", "until") in that zone too, so
 * both sides agree on the day even when the browser sits in a zone far away from the profile's.
 */
export function dateInputToIso(value: string | null | undefined, timeZone: string): string | null {
	if (!value) return null;
	const [y, m, d] = value.split('-').map(Number);
	if (!y || !m || !d) return null;
	return noonOn(dayKey(y, m, d), timeZone).toISOString();
}

export function isoToDateInput(iso: string | null | undefined, timeZone: string): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return dayKeyOf(d, timeZone);
}

/** Local midnight of the calendar day `value` falls on. */
export function startOfDay(value: string | Date): Date {
	const d = new Date(value);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** `days` calendar days after `date` (DST-safe: works on date parts, not milliseconds). */
export function addDays(date: Date, days: number): Date {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** Whole calendar days from `a` to `b` (positive when b is later), ignoring time of day and DST. */
export function diffDays(a: Date, b: Date): number {
	return Math.round(
		(Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) -
			Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) /
			86400000
	);
}

/** A picked day plus an optional "HH:MM": that wall-clock time, or the day's noon (a whole day) without one. */
export function dateTimeToIso(
	day: string | null | undefined,
	time: string | null | undefined,
	timeZone: string
): { iso: string | null; hasTime: boolean } {
	const iso = dateInputToIso(day, timeZone);
	const m = /^(\d{1,2}):(\d{2})$/.exec(time ?? '');
	if (!iso || !m || Number(m[1]) > 23 || Number(m[2]) > 59) return { iso, hasTime: false };
	return {
		iso: timeOn(dayKeyOf(iso, timeZone), Number(m[1]), Number(m[2]), timeZone).toISOString(),
		hasTime: true
	};
}

/** The "HH:MM" an `<input type="time">` shows for an instant, in `timeZone`. */
export function isoToTimeInput(iso: string | null | undefined, timeZone: string): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	const { hour, minute } = timeOfDay(d, timeZone);
	return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** A task's date as text: with its time when it has one, otherwise just the day. */
export function formatTaskDate(value: string | null | undefined, hasTime: boolean | undefined): string {
	return hasTime ? fmt.dateTime(value) : fmt.date(value);
}

/**
 * Past due and not done. A timed task is overdue once its time has passed; a whole-day task only once its
 * day has ended in `timeZone` (the same rule as the API's `overdue` filter).
 */
export function isOverdue(
	task: Pick<Task, 'dueDate' | 'dueHasTime' | 'status'>,
	timeZone: string,
	now: Date = new Date()
): boolean {
	if (!task.dueDate || task.status === 'done') return false;
	const due = new Date(task.dueDate);
	if (task.dueHasTime) return due.getTime() < now.getTime();
	return dayKeyOf(due, timeZone) < dayKeyOf(now, timeZone);
}

/**
 * Is a due date past a project deadline? The same rule as the API: two timed values compare as instants,
 * anything else by calendar day in `timeZone` (a whole-day date lasts until its day ends).
 */
export function exceedsDeadline(
	due: string,
	dueHasTime: boolean | undefined,
	deadline: Pick<ProjectDeadline, 'date' | 'hasTime'>,
	timeZone: string
): boolean {
	if (dueHasTime && deadline.hasTime) return new Date(due).getTime() > new Date(deadline.date).getTime();
	return dayKeyOf(due, timeZone) > dayKeyOf(deadline.date, timeZone);
}

/** An open task due after the project deadline it lives under (it is allowed, the UI warns). */
export function pastProjectDeadline(
	task: Pick<Task, 'dueDate' | 'dueHasTime' | 'status' | 'projectDeadline'>,
	timeZone: string
): boolean {
	if (!task.dueDate || !task.projectDeadline || task.status === 'done') return false;
	return exceedsDeadline(task.dueDate, task.dueHasTime, task.projectDeadline, timeZone);
}

/**
 * The whole-day date fields to send for a form ("2030-01-10" values): each changed one as its noon with no time
 * of day, null when it was cleared; unchanged ones are left out, so they keep what they had.
 */
export function wholeDayFields(
	fields: Record<'startDate' | 'dueDate', { day: string; loaded?: string }>,
	timeZone: string
): Record<string, string | boolean | null> {
	const out: Record<string, string | boolean | null> = {};
	for (const [field, flag] of [
		['startDate', 'startHasTime'],
		['dueDate', 'dueHasTime']
	] as const) {
		const { day, loaded = '' } = fields[field];
		if (day === loaded) continue;
		out[field] = day ? dateInputToIso(day, timeZone) : null;
		out[flag] = false;
	}
	return out;
}

/** The strictest of several deadlines (the one that ends first in `timeZone`), or null when there is none. */
export function earliestDeadline<T extends Pick<ProjectDeadline, 'date' | 'hasTime'>>(
	deadlines: T[],
	timeZone: string
): T | null {
	const end = (d: T) =>
		(d.hasTime ? new Date(d.date) : dayBounds(dayKeyOf(d.date, timeZone), timeZone).end).getTime();
	let best: T | null = null;
	for (const d of deadlines) if (!best || end(d) < end(best)) best = d;
	return best;
}
