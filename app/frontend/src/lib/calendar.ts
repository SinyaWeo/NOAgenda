/**
 * Calendar maths on plain calendar days ("2026-11-16" keys) in a time zone.
 *
 * A whole-day date is stored as noon UTC of its day and is that day for everybody (`keyToDate`, `dayOf`). A timed one
 * is an instant; a calendar shows it on the day it falls on *in the user's zone*, so a task due
 * 23:30 in Prague is not shown on the next day for someone whose browser sits in UTC. Day keys are compared
 * and shifted with UTC date arithmetic, which has no daylight-saving days to trip over.
 */

import type { Task } from '#lib/types.js';

export type DayKey = string;

/** Sunday = 0, Monday = 1. */
export type WeekStart = 0 | 1;

/**
 * The zone to count days in: the one saved in the profile (the backend counts repeat dates in it too, so
 * 'UTC' really means UTC), or the browser's when none is saved or it is not a zone this browser knows.
 */
export function effectiveZone(timeZone?: string | null): string {
	const browser = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
	if (!timeZone) return browser;
	try {
		new Intl.DateTimeFormat('en', { timeZone });
		return timeZone;
	} catch {
		return browser;
	}
}

const pad = (n: number) => String(n).padStart(2, '0');

export function dayKey(year: number, month: number, day: number): DayKey {
	const d = new Date(Date.UTC(year, month - 1, day));
	return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function keyParts(key: DayKey): { year: number; month: number; day: number } {
	const [year, month, day] = key.split('-').map(Number);
	return { year, month, day };
}

/** UTC noon of a day: how a whole day is stored, and safe to hand to an Intl formatter that runs in UTC. */
export function keyToDate(key: DayKey): Date {
	const { year, month, day } = keyParts(key);
	return new Date(Date.UTC(year, month - 1, day, 12));
}

export function addDaysKey(key: DayKey, days: number): DayKey {
	const { year, month, day } = keyParts(key);
	return dayKey(year, month, day + days);
}

export function diffDaysKey(a: DayKey, b: DayKey): number {
	return Math.round((keyToDate(b).getTime() - keyToDate(a).getTime()) / 86400000);
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekdayOfKey(key: DayKey): number {
	return keyToDate(key).getUTCDay();
}

type Wall = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const clocks = new Map<string, Intl.DateTimeFormat>();

/** Building a formatter is slow, and a list reads the clock many times. */
function clockOf(timeZone: string): Intl.DateTimeFormat {
	let clock = clocks.get(timeZone);
	if (!clock) {
		clock = new Intl.DateTimeFormat('en-US', {
			timeZone,
			hourCycle: 'h23',
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric',
			second: 'numeric'
		});
		clocks.set(timeZone, clock);
	}
	return clock;
}

function wallClock(ms: number, timeZone: string): Wall {
	const parts = clockOf(timeZone).formatToParts(new Date(ms));
	const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
	return {
		year: get('year'),
		month: get('month'),
		day: get('day'),
		hour: get('hour'),
		minute: get('minute'),
		second: get('second')
	};
}

/** The calendar day an instant falls on in `timeZone`. */
export function dayKeyOf(value: string | Date, timeZone: string): DayKey {
	const w = wallClock(new Date(value).getTime(), timeZone);
	return dayKey(w.year, w.month, w.day);
}

/** The zone to read a date in: a whole day (no time) is the same day everywhere. */
const dateZone = (hasTime: boolean | null | undefined, timeZone: string) => (hasTime ? timeZone : 'UTC');

/** The calendar day of a task's date: its own for a whole day, the one it falls on in `timeZone` for a timed one. */
export function dayOf(value: string | Date, hasTime: boolean | null | undefined, timeZone: string): DayKey {
	return dayKeyOf(value, dateZone(hasTime, timeZone));
}

/** Milliseconds `timeZone` is ahead of UTC at the instant `ms`. */
function offsetAt(ms: number, timeZone: string): number {
	const w = wallClock(ms, timeZone);
	return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - Math.floor(ms / 1000) * 1000;
}

/**
 * The instant at which the wall clock in `timeZone` reads this date and time, by the same rule as the backend's
 * `fromZoned`: a time skipped by a clock change lands just after the gap, a repeated one is its first occurrence.
 */
function instantAt(w: Wall, timeZone: string): Date {
	const wall = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
	const day = 86_400_000;
	const offsets = new Set([wall - day, wall, wall + day].map((ms) => offsetAt(ms, timeZone)));
	const hits = [...offsets].map((o) => wall - o).filter((ms) => ms + offsetAt(ms, timeZone) === wall);
	return new Date(hits.length ? Math.min(...hits) : wall - Math.min(...offsets));
}

/** The instant a calendar day reads `hour:minute` on the wall clock in `timeZone`. */
export function timeOn(key: DayKey, hour: number, minute: number, timeZone: string): Date {
	return instantAt({ ...keyParts(key), hour, minute, second: 0 }, timeZone);
}

/** The wall-clock time of an instant in `timeZone`. */
export function timeOfDay(value: string | Date, timeZone: string): { hour: number; minute: number } {
	const w = wallClock(new Date(value).getTime(), timeZone);
	return { hour: w.hour, minute: w.minute };
}

/** A task's date moved to another calendar day: a whole day to that day, a timed one keeping its time in `timeZone`. */
export function moveToDay(
	value: string | Date,
	hasTime: boolean | null | undefined,
	target: DayKey,
	timeZone: string
): Date {
	if (!hasTime) return keyToDate(target);
	const w = wallClock(new Date(value).getTime(), timeZone);
	const t = keyParts(target);
	return instantAt({ ...w, year: t.year, month: t.month, day: t.day }, timeZone);
}

/** Start of a day and the last millisecond of it, in `timeZone`. */
export function dayBounds(key: DayKey, timeZone: string): { start: Date; end: Date } {
	const { year, month, day } = keyParts(key);
	const start = instantAt({ year, month, day, hour: 0, minute: 0, second: 0 }, timeZone);
	const next = keyParts(addDaysKey(key, 1));
	const end = new Date(instantAt({ ...next, hour: 0, minute: 0, second: 0 }, timeZone).getTime() - 1);
	return { start, end };
}

/** The seven days of the week `key` is in. */
export function weekRow(key: DayKey, weekStart: WeekStart): DayKey[] {
	const first = addDaysKey(key, -((weekdayOfKey(key) - weekStart + 7) % 7));
	return Array.from({ length: 7 }, (_, i) => addDaysKey(first, i));
}

/** The weeks that show a month (4 to 6 rows of 7), including the neighbouring months' days. */
export function monthGrid(year: number, month: number, weekStart: WeekStart): DayKey[][] {
	const first = dayKey(year, month, 1);
	const last = dayKey(year, month + 1, 0);
	const rows: DayKey[][] = [];
	for (let row = weekRow(first, weekStart); ; row = weekRow(addDaysKey(row[0], 7), weekStart)) {
		rows.push(row);
		if (row[6] >= last) break;
	}
	return rows;
}

/** Group items by the day their date falls on. */
export function bucketByDay<T>(
	items: T[],
	dateOf: (item: T) => string,
	timed: (item: T) => boolean,
	timeZone: string
): Map<DayKey, T[]> {
	const out = new Map<DayKey, T[]>();
	for (const item of items) {
		const key = dayOf(dateOf(item), timed(item), timeZone);
		const list = out.get(key);
		if (list) list.push(item);
		else out.set(key, [item]);
	}
	return out;
}

/** One day's items in calendar order: whole-day ones first (in their given order), then timed ones by time. */
export function sortDay<T>(items: T[], timed: (item: T) => boolean, at: (item: T) => string): T[] {
	return items
		.map((item, index) => ({ item, index, timed: timed(item), ms: new Date(at(item)).getTime() }))
		.sort((a, b) => {
			if (a.timed !== b.timed) return a.timed ? 1 : -1;
			return (a.timed ? a.ms - b.ms : 0) || a.index - b.index;
		})
		.map((x) => x.item);
}

/** The new dates when a task is dropped on `target`: the due date moves there and the start date by the same number of days. */
export function rescheduled(
	task: Pick<Task, 'dueDate' | 'dueHasTime' | 'startDate' | 'startHasTime'>,
	target: DayKey,
	timeZone: string
): { dueDate: string; startDate?: string } {
	const out: { dueDate: string; startDate?: string } = {
		dueDate: moveToDay(task.dueDate as string, task.dueHasTime, target, timeZone).toISOString()
	};
	if (task.startDate && task.dueDate) {
		const delta = diffDaysKey(dayOf(task.dueDate, task.dueHasTime, timeZone), target);
		out.startDate = moveToDay(
			task.startDate,
			task.startHasTime,
			addDaysKey(dayOf(task.startDate, task.startHasTime, timeZone), delta),
			timeZone
		).toISOString();
	}
	return out;
}
