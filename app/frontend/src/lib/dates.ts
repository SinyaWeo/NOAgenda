import { dayBounds, dayKey, dayKeyOf, dayOf, keyToDate, timeOfDay, timeOn } from '#lib/calendar.js';
import { fmt } from '#lib/i18n/index.js';
import type { ProjectDeadline, Task } from '#lib/types.js';

/**
 * Date-only form fields ("2026-11-16") <-> the ISO timestamps the API stores.
 *
 * A picked day is a calendar day, the same one for everybody: it is stored as noon UTC of that day and read back in
 * UTC (the backend's `common/whole-day.ts`). Only a date with a time is an instant, read in the user's profile zone
 * (`userTimeZone()`).
 */
export function dateInputToIso(value: string | null | undefined): string | null {
	if (!value) return null;
	const [y, m, d] = value.split('-').map(Number);
	if (!y || !m || !d) return null;
	return keyToDate(dayKey(y, m, d)).toISOString();
}

export function isoToDateInput(
	iso: string | null | undefined,
	hasTime: boolean | undefined,
	timeZone: string
): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return dayOf(d, hasTime, timeZone);
}

/**
 * Is this day ("2027-03-05") in a year the API takes? A date input reports every keystroke, so while "2027" is being
 * typed the year is 2, then 20, then 202: not dates to save.
 */
export function isSaneDay(day: string): boolean {
	const year = Number(day.split('-')[0]);
	return year >= 1900 && year <= 2200;
}

/** A picked day plus an optional "HH:MM": that wall-clock time, or the whole day without one. */
export function dateTimeToIso(
	day: string | null | undefined,
	time: string | null | undefined,
	timeZone: string
): { iso: string | null; hasTime: boolean } {
	const iso = dateInputToIso(day);
	const m = /^(\d{1,2}):(\d{2})$/.exec(time ?? '');
	if (!iso || !m || Number(m[1]) > 23 || Number(m[2]) > 59) return { iso, hasTime: false };
	return {
		iso: timeOn(dayKeyOf(iso, 'UTC'), Number(m[1]), Number(m[2]), timeZone).toISOString(),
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
	return hasTime ? fmt.dateTime(value) : fmt.day(value);
}

/** A date from the history or an approval: "2026-11-16" is a whole day, anything else an instant. */
export function formatDateText(value: string): string {
	return /^\d{4}-\d{2}-\d{2}$/.test(value) ? fmt.day(value) : fmt.dateTime(value);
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
	return dayOf(due, false, timeZone) < dayKeyOf(now, timeZone);
}

/**
 * Is a due date past a project deadline? The same rule as the API: two timed values compare as instants,
 * anything else by calendar day (a whole-day date lasts until its day ends).
 */
export function exceedsDeadline(
	due: string,
	dueHasTime: boolean | undefined,
	deadline: Pick<ProjectDeadline, 'date' | 'hasTime'>,
	timeZone: string
): boolean {
	if (dueHasTime && deadline.hasTime) return new Date(due).getTime() > new Date(deadline.date).getTime();
	return dayOf(due, dueHasTime, timeZone) > dayOf(deadline.date, deadline.hasTime, timeZone);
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
 * The whole-day date fields to send for a form ("2030-01-10" values): each changed one as a day with no time
 * of day, null when it was cleared; unchanged ones are left out, so they keep what they had.
 */
export function wholeDayFields(
	fields: Record<'startDate' | 'dueDate', { day: string; loaded?: string }>
): Record<string, string | boolean | null> {
	const out: Record<string, string | boolean | null> = {};
	for (const [field, flag] of [
		['startDate', 'startHasTime'],
		['dueDate', 'dueHasTime']
	] as const) {
		const { day, loaded = '' } = fields[field];
		if (day === loaded) continue;
		out[field] = day ? dateInputToIso(day) : null;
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
		(d.hasTime ? new Date(d.date) : dayBounds(dayOf(d.date, false, timeZone), timeZone).end).getTime();
	let best: T | null = null;
	for (const d of deadlines) if (!best || end(d) < end(best)) best = d;
	return best;
}
