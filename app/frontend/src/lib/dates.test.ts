import { describe, expect, it } from 'vitest';
import {
	addDays,
	dateInputToIso,
	dateTimeToIso,
	diffDays,
	exceedsDeadline,
	formatTaskDate,
	isOverdue,
	isoToDateInput,
	isoToTimeInput,
	pastProjectDeadline,
	wholeDayFields,
	startOfDay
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
					const iso = dateInputToIso(day, profile)!;
					expect(isoToDateInput(iso, profile), `${day} in ${profile}`).toBe(day);
				}
			});
		}
	}
	it('stores noon of the picked day in the profile zone, whatever the browser zone', () => {
		env.TZ = 'Pacific/Kiritimati'; // UTC+14
		expect(dateInputToIso('2026-03-10', 'America/Los_Angeles')).toBe('2026-03-10T19:00:00.000Z');
		expect(dateInputToIso('2026-03-10', 'UTC')).toBe('2026-03-10T12:00:00.000Z');
		env.TZ = 'Pacific/Pago_Pago'; // UTC-11
		expect(dateInputToIso('2026-03-10', 'Pacific/Kiritimati')).toBe('2026-03-09T22:00:00.000Z');
	});
	it('handles empty and invalid input', () => {
		expect(dateInputToIso('', 'UTC')).toBeNull();
		expect(dateInputToIso(undefined, 'UTC')).toBeNull();
		expect(dateInputToIso('garbage', 'UTC')).toBeNull();
		expect(isoToDateInput(null, 'UTC')).toBe('');
		expect(isoToDateInput('nope', 'UTC')).toBe('');
	});
});

describe('day math', () => {
	it('counts calendar days across DST changes', () => {
		env.TZ = 'Europe/Prague';
		expect(diffDays(new Date(2026, 2, 28), new Date(2026, 2, 30))).toBe(2);
		expect(diffDays(new Date(2026, 9, 24), new Date(2026, 9, 26))).toBe(2);
		expect(diffDays(new Date(2026, 5, 2), new Date(2026, 5, 1))).toBe(-1);
	});
	it('adds days over month ends', () => {
		expect(addDays(new Date(2026, 0, 31), 1).getMonth()).toBe(1);
		expect(startOfDay('2026-11-16T15:30:00').getHours()).toBe(0);
	});
});

describe('time of day', () => {
	const TZ = 'Europe/Prague';

	it('a day without a time is its noon; with one, that wall-clock time', () => {
		expect(dateTimeToIso('2026-12-05', '', TZ)).toEqual({ iso: '2026-12-05T11:00:00.000Z', hasTime: false });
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
			iso: '2026-12-05T11:00:00.000Z',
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

	it('a whole-day task is overdue once its day has ended; a timed one once its time passed', () => {
		const wholeDay = { dueDate: '2026-12-05T11:00:00.000Z', dueHasTime: false, status: 'open' as const };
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
	// 10 Jan as a whole day (its noon in Prague).
	const wholeDay = { date: '2030-01-10T11:00:00Z', hasTime: false };

	it('compares days unless both sides have a time, like the API', () => {
		expect(exceedsDeadline('2030-01-10T11:00:00Z', false, wholeDay, Z)).toBe(false);
		expect(exceedsDeadline('2030-01-11T11:00:00Z', false, wholeDay, Z)).toBe(true);
		expect(exceedsDeadline('2030-01-10T22:30:00Z', true, wholeDay, Z)).toBe(false); // 23:30 local
		expect(exceedsDeadline('2030-01-10T23:30:00Z', true, wholeDay, Z)).toBe(true); // next day local
		const timed = { date: '2030-01-10T15:00:00Z', hasTime: true };
		expect(exceedsDeadline('2030-01-10T15:01:00Z', true, timed, Z)).toBe(true);
		expect(exceedsDeadline('2030-01-10T11:00:00Z', false, timed, Z)).toBe(false);
	});

	it('warns only for an open task with a deadline above it', () => {
		const task = {
			dueDate: '2030-01-12T11:00:00Z',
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
	it('sends changed days as noon without a time, cleared ones as null, and leaves the rest out', () => {
		const out = wholeDayFields(
			{ startDate: { day: '2030-01-05', loaded: '2030-01-05' }, dueDate: { day: '2030-01-10', loaded: '' } },
			'UTC'
		);
		expect(out).toEqual({ dueDate: '2030-01-10T12:00:00.000Z', dueHasTime: false });
		expect(
			wholeDayFields({ startDate: { day: '', loaded: '2030-01-05' }, dueDate: { day: '' } }, 'UTC')
		).toEqual({
			startDate: null,
			startHasTime: false
		});
	});
});
