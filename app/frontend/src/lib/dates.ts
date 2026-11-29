import { dayKey, dayKeyOf, noonOn, timeOfDay, timeOn } from '#lib/calendar.js';
import { fmt } from '#lib/i18n/index.js';
import type { Task } from '#lib/types.js';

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
