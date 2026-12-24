import { describe, expect, it } from 'vitest';
import {
	addDaysKey,
	bucketByDay,
	dayBounds,
	dayKeyOf,
	diffDaysKey,
	effectiveZone,
	monthGrid,
	moveToDay,
	rescheduled,
	timeOn,
	weekRow,
	sortDay
} from './calendar';

describe('day keys', () => {
	it('shift and diff across month and year ends', () => {
		expect(addDaysKey('2026-12-31', 1)).toBe('2027-01-01');
		expect(addDaysKey('2026-03-01', -1)).toBe('2026-02-28');
		expect(diffDaysKey('2026-03-28', '2026-03-30')).toBe(2);
		expect(diffDaysKey('2026-04-02', '2026-03-30')).toBe(-3);
	});
	it('are counted in the given zone', () => {
		const late = '2026-11-16T23:30:00Z';
		expect(dayKeyOf(late, 'UTC')).toBe('2026-11-16');
		expect(dayKeyOf(late, 'Europe/Prague')).toBe('2026-11-17');
		expect(dayKeyOf(late, 'America/Los_Angeles')).toBe('2026-11-16');
	});
	it('use the saved zone, UTC included, and the browser zone when none or an unknown one is saved', () => {
		expect(effectiveZone('Europe/Prague')).toBe('Europe/Prague');
		expect(effectiveZone('UTC')).toBe('UTC');
		expect(effectiveZone('Not/AZone')).toBe(effectiveZone(null));
		expect(effectiveZone(undefined)).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
	});
});

describe('grids', () => {
	it('week rows start on the chosen weekday', () => {
		expect(weekRow('2026-11-18', 1)[0]).toBe('2026-11-16'); // Wed -> Monday
		expect(weekRow('2026-11-18', 0)[0]).toBe('2026-11-15'); // Sunday
		expect(weekRow('2026-11-16', 1)).toHaveLength(7);
	});
	it('month grids cover the whole month in complete weeks', () => {
		const g = monthGrid(2026, 11, 1);
		expect(g.every((r) => r.length === 7)).toBe(true);
		expect(g[0][0]).toBe('2026-10-26'); // Nov 1 2026 is a Sunday
		expect(g.flat()).toContain('2026-11-30');
		expect(g.at(-1)![6] >= '2026-11-30').toBe(true);
	});
	it('February 2027 starting on Monday needs only four rows', () => {
		expect(monthGrid(2027, 2, 1)).toHaveLength(4);
	});
	it('a month can need six rows', () => {
		expect(monthGrid(2026, 3, 1)).toHaveLength(6); // Mar 1 2026 is a Sunday
	});
});

describe('moving to another day', () => {
	it('keeps the time of day in the zone', () => {
		const out = moveToDay('2026-11-16T08:30:00Z', true, '2026-11-20', 'Europe/Prague');
		expect(out.toISOString()).toBe('2026-11-20T08:30:00.000Z');
	});
	it('keeps the local time across a clock change', () => {
		// 09:00 Prague on 2026-03-24 (+01:00) moved past 2026-03-29 (+02:00) is 09:00 local = 07:00Z
		const out = moveToDay('2026-03-24T08:00:00Z', true, '2026-03-31', 'Europe/Prague');
		expect(out.toISOString()).toBe('2026-03-31T07:00:00.000Z');
	});
	it('moves the start date by the same number of days', () => {
		const out = rescheduled(
			{
				dueDate: '2026-11-16T09:00:00Z',
				dueHasTime: true,
				startDate: '2026-11-14T09:00:00Z',
				startHasTime: true
			},
			'2026-11-20',
			'UTC'
		);
		expect(out).toEqual({ dueDate: '2026-11-20T09:00:00.000Z', startDate: '2026-11-18T09:00:00.000Z' });
	});
	it('leaves out the start date when there is none', () => {
		expect(rescheduled({ dueDate: '2026-11-16T09:00:00Z', dueHasTime: true }, '2026-11-17', 'UTC')).toEqual({
			dueDate: '2026-11-17T09:00:00.000Z'
		});
	});
	it('a whole day goes to exactly the day it is dropped on, a timed start keeps its time', () => {
		for (const zone of ['Pacific/Auckland', 'Europe/Prague', 'Pacific/Honolulu']) {
			const task = { dueDate: '2026-11-16T12:00:00Z', startDate: '2026-11-15T12:00:00Z' };
			expect(rescheduled(task, '2026-11-20', zone)).toEqual({
				dueDate: '2026-11-20T12:00:00.000Z',
				startDate: '2026-11-19T12:00:00.000Z'
			});
		}
		const timed = { dueDate: '2026-11-16T12:00:00Z', startDate: '2026-11-14T20:00:00Z', startHasTime: true };
		// 09:00 on the 15th in Auckland.
		expect(rescheduled(timed, '2026-11-17', 'Pacific/Auckland').startDate).toBe('2026-11-15T20:00:00.000Z');
	});
});

describe('bounds and buckets', () => {
	it('a day spans 23 hours when the clocks go forward', () => {
		const { start, end } = dayBounds('2026-03-29', 'Europe/Prague');
		expect(Math.round((end.getTime() + 1 - start.getTime()) / 3600000)).toBe(23);
	});
	it('buckets by day in the zone', () => {
		const m = bucketByDay(
			[{ d: '2026-11-16T23:30:00Z' }, { d: '2026-11-16T10:00:00Z' }],
			(x) => x.d,
			() => true,
			'Europe/Prague'
		);
		expect(m.get('2026-11-17')).toHaveLength(1);
		expect(m.get('2026-11-16')).toHaveLength(1);
	});
	it('buckets a whole day on its own day in every zone', () => {
		for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
			const m = bucketByDay(
				['2026-11-16T12:00:00Z'],
				(x) => x,
				() => false,
				zone
			);
			expect([...m.keys()]).toEqual(['2026-11-16']);
		}
	});
});

describe('sortDay', () => {
	it('puts whole-day items first in their order, then timed ones by time', () => {
		const items = [
			{ id: 'b', timed: true, at: '2026-12-05T15:00:00Z' },
			{ id: 'x', timed: false, at: '2026-12-05T11:00:00Z' },
			{ id: 'a', timed: true, at: '2026-12-05T08:00:00Z' },
			{ id: 'y', timed: false, at: '2026-12-05T11:00:00Z' }
		];
		expect(
			sortDay(
				items,
				(i) => i.timed,
				(i) => i.at
			).map((i) => i.id)
		).toEqual(['x', 'y', 'a', 'b']);
	});
});

describe('clock changes (the same rule as the backend)', () => {
	it('a skipped time lands just after the gap, a repeated one is its first occurrence', () => {
		expect(timeOn('2027-03-14', 2, 30, 'America/New_York').toISOString()).toBe('2027-03-14T07:30:00.000Z');
		expect(timeOn('2027-03-28', 2, 30, 'Europe/Prague').toISOString()).toBe('2027-03-28T01:30:00.000Z');
		expect(timeOn('2027-10-31', 2, 30, 'Europe/Prague').toISOString()).toBe('2027-10-31T00:30:00.000Z');
	});
	it('a day whose midnight is skipped starts on that day', () => {
		const { start } = dayBounds('2027-09-05', 'America/Santiago');
		expect(dayKeyOf(start, 'America/Santiago')).toBe('2027-09-05');
	});
});
