import { describe, expect, it } from 'vitest';
import {
	isSaneDay,
	dateInputToIso,
	dateTimeToIso,
	exceedsDeadline,
	formatDateText,
	formatTaskDate,
	isOverdue,
	isoToDateInput,
	isoToTimeInput,
	pastProjectDeadline,
	wholeDayFields
} from './dates';

// (this project's tsconfig has no Node types; the test runner is Node, so reach process through globalThis)
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

describe('date-only form values', () => {
	const ZONES = [
		'America/Los_Angeles',
		'Europe/Prague',
		'Pacific/Auckland',
		'Pacific/Kiritimati',
		'Pacific/Pago_Pago',
		'UTC'
	];
	for (const browser of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/Prague']) {
		for (const profile of ZONES) {
			it(`round-trips the picked day in profile zone ${profile} with the browser in ${browser}`, () => {
				env.TZ = browser;
				for (const day of ['2026-11-16', '2026-01-01', '2026-12-31', '2028-02-29', '2026-03-29']) {
					const iso = dateInputToIso(day)!;
					expect(isoToDateInput(iso, false, profile), `${day} in ${profile}`).toBe(day);
				}
			});
		}
	}
	it('stores a picked day as noon UTC, whatever zone the browser is in', () => {
		for (const browser of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
			env.TZ = browser;
			expect(dateInputToIso('2026-03-10')).toBe('2026-03-10T12:00:00.000Z');
		}
	});
	it('a timed date shows the day it falls on in the profile zone', () => {
		expect(isoToDateInput('2026-03-10T12:00:00Z', true, 'Pacific/Auckland')).toBe('2026-03-11');
	});
	it('handles empty and invalid input', () => {
		expect(dateInputToIso('')).toBeNull();
		expect(dateInputToIso(undefined)).toBeNull();
		expect(dateInputToIso('garbage')).toBeNull();
		expect(isoToDateInput(null, false, 'UTC')).toBe('');
		expect(isoToDateInput('nope', true, 'UTC')).toBe('');
	});
});

describe('isSaneDay', () => {
	it('skips the years a date input passes through while one is typed', () => {
		expect(['0002-03-05', '0202-03-05', '2027-03-05', '9999-03-05'].map(isSaneDay)).toEqual([
			false,
			false,
			true,
			false
		]);
	});
});

describe('time of day', () => {
	const TZ = 'Europe/Prague';

	it('a day without a time is a whole day; with one, that wall-clock time', () => {
		expect(dateTimeToIso('2026-12-05', '', TZ)).toEqual({ iso: '2026-12-05T12:00:00.000Z', hasTime: false });
		expect(dateTimeToIso('2026-12-05', '09:30', TZ)).toEqual({
			iso: '2026-12-05T08:30:00.000Z',
			hasTime: true
		});
		// Summer time: Prague is UTC+2 on 29 March 2026 (the clocks went forward that night).
		expect(dateTimeToIso('2026-03-29', '09:30', TZ)).toEqual({
			iso: '2026-03-29T07:30:00.000Z',
			hasTime: true
		});
		expect(dateTimeToIso('2026-12-05', '25:00', TZ)).toEqual({
			iso: '2026-12-05T12:00:00.000Z',
			hasTime: false
		});
		expect(dateTimeToIso('', '09:30', TZ)).toEqual({ iso: null, hasTime: false });
	});

	it('reads the time back in the profile zone', () => {
		expect(isoToTimeInput('2026-12-05T08:30:00.000Z', TZ)).toBe('09:30');
		expect(isoToTimeInput('2026-12-05T08:30:00.000Z', 'America/New_York')).toBe('03:30');
		expect(isoToTimeInput(null, TZ)).toBe('');
	});

	it('formats with the time only when there is one', () => {
		const iso = '2026-12-05T08:30:00.000Z';
		expect(formatTaskDate(iso, false)).not.toMatch(/\d:\d\d/);
		expect(formatTaskDate(iso, true)).toMatch(/\d:\d\d/);
	});

	it('a whole day reads the same in every zone, and is overdue once it ended there', () => {
		const task = { dueDate: '2026-12-05T12:00:00.000Z', dueHasTime: false, status: 'open' as const };
		expect(formatTaskDate(task.dueDate, false)).toContain('5');
		expect(formatDateText('2026-12-05')).toBe(formatTaskDate(task.dueDate, false));
		expect(formatDateText('2026-12-05T08:30:00.000Z')).toMatch(/\d:\d\d/);
		const now = new Date('2026-12-05T10:30:00Z'); // 23:30 on the 5th in Auckland
		expect(isOverdue(task, 'Pacific/Auckland', now)).toBe(false);
		expect(isOverdue(task, 'Pacific/Auckland', new Date('2026-12-05T11:30:00Z'))).toBe(true);
		expect(isOverdue(task, 'Pacific/Honolulu', new Date('2026-12-06T09:30:00Z'))).toBe(false);
	});

	it('a whole-day task is overdue once its day has ended; a timed one once its time passed', () => {
		const wholeDay = { dueDate: '2026-12-05T12:00:00.000Z', dueHasTime: false, status: 'open' as const };
		const timed = { dueDate: '2026-12-05T08:30:00.000Z', dueHasTime: true, status: 'open' as const };
		const lateEvening = new Date('2026-12-05T22:30:00Z'); // 23:30 in Prague, still the 5th
		const nextDay = new Date('2026-12-05T23:30:00Z'); // 00:30 on the 6th in Prague
		expect(isOverdue(wholeDay, TZ, lateEvening)).toBe(false);
		expect(isOverdue(wholeDay, TZ, nextDay)).toBe(true);
		expect(isOverdue(timed, TZ, new Date('2026-12-05T08:29:00Z'))).toBe(false);
		expect(isOverdue(timed, TZ, new Date('2026-12-05T08:31:00Z'))).toBe(true);
		expect(isOverdue({ ...timed, status: 'done' }, TZ, nextDay)).toBe(false);
		expect(isOverdue({ dueDate: null, status: 'open' }, TZ, nextDay)).toBe(false);
	});
});

describe('project deadline', () => {
	const Z = 'Europe/Prague';
	// 10 Jan as a whole day.
	const wholeDay = { date: '2030-01-10T12:00:00Z', hasTime: false };

	it('compares days unless both sides have a time, like the API', () => {
		expect(exceedsDeadline('2030-01-10T12:00:00Z', false, wholeDay, Z)).toBe(false);
		expect(exceedsDeadline('2030-01-11T12:00:00Z', false, wholeDay, Z)).toBe(true);
		expect(exceedsDeadline('2030-01-10T22:30:00Z', true, wholeDay, Z)).toBe(false); // 23:30 local
		expect(exceedsDeadline('2030-01-10T23:30:00Z', true, wholeDay, Z)).toBe(true); // next day local
		const timed = { date: '2030-01-10T15:00:00Z', hasTime: true };
		expect(exceedsDeadline('2030-01-10T15:01:00Z', true, timed, Z)).toBe(true);
		expect(exceedsDeadline('2030-01-10T12:00:00Z', false, timed, Z)).toBe(false);
	});

	it('warns only for an open task with a deadline above it', () => {
		const task = {
			dueDate: '2030-01-12T12:00:00Z',
			dueHasTime: false,
			status: 'open' as const,
			projectDeadline: { ...wholeDay, projectId: 1 }
		};
		expect(pastProjectDeadline(task, Z)).toBe(true);
		expect(pastProjectDeadline({ ...task, status: 'done' }, Z)).toBe(false);
		expect(pastProjectDeadline({ ...task, projectDeadline: null }, Z)).toBe(false);
		expect(pastProjectDeadline({ ...task, dueDate: null }, Z)).toBe(false);
	});
});

describe('wholeDayFields', () => {
	it('sends changed days without a time, cleared ones as null, and leaves the rest out', () => {
		const out = wholeDayFields({
			startDate: { day: '2030-01-05', loaded: '2030-01-05' },
			dueDate: { day: '2030-01-10', loaded: '' }
		});
		expect(out).toEqual({ dueDate: '2030-01-10T12:00:00.000Z', dueHasTime: false });
		expect(wholeDayFields({ startDate: { day: '', loaded: '2030-01-05' }, dueDate: { day: '' } })).toEqual({
			startDate: null,
			startHasTime: false
		});
	});
});
