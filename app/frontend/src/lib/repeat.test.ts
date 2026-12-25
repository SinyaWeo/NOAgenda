import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('#lib/i18n/index.js', () => ({
	locale: { current: 'en' },
	fmt: { day: (d: string) => `D(${d})`, number: String },
	t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
}));

import {
	describeRepeat,
	emptyRepeat,
	formFromTask,
	parseWeekdays,
	repeatPayload,
	repeatProblem,
	toggleWeekday,
	weekdayName
} from './repeat';

describe('repeat form', () => {
	beforeEach(() => vi.clearAllMocks());

	it('a task that does not repeat gives the empty form, and clearing sends nulls for every field', () => {
		expect(formFromTask({ repeatAfter: null })).toEqual(emptyRepeat());
		expect(formFromTask({ repeatAfter: 0, repeatMode: 'weekly' })).toEqual(emptyRepeat());
		expect(repeatPayload(emptyRepeat())).toEqual({
			repeatAfter: null,
			repeatMode: null,
			repeatWeekdays: null,
			repeatUntil: null,
			repeatCount: null,
			repeatResetSubtasks: true
		});
	});

	it('reads a weekly task with an end date and writes the same rule back', () => {
		const form = formFromTask({
			repeatAfter: 2,
			repeatMode: 'weekly',
			repeatWeekdays: '5,1,3',
			repeatUntil: '2030-12-31T12:00:00.000Z',
			repeatCount: null
		});
		expect(form).toMatchObject({
			kind: 'weekly',
			every: 2,
			weekdays: [1, 3, 5],
			end: 'until',
			until: '2030-12-31'
		});
		const payload = repeatPayload(form);
		expect(payload).toMatchObject({
			repeatAfter: 2,
			repeatMode: 'weekly',
			repeatWeekdays: '1,3,5',
			repeatCount: null
		});
		expect(payload.repeatUntil).toBe('2030-12-31T12:00:00.000Z');
	});

	it('resets subtasks unless the task opts out, and sends the choice back', () => {
		expect(formFromTask({ repeatAfter: 1 }).resetSubtasks).toBe(true);
		const form = formFromTask({ repeatAfter: 1, repeatResetSubtasks: false });
		expect(form.resetSubtasks).toBe(false);
		expect(repeatPayload(form).repeatResetSubtasks).toBe(false);
		expect(repeatPayload({ ...form, kind: 'none' }).repeatResetSubtasks).toBe(true);
	});

	it('a count wins over an end date, and unknown or missing modes read as plain days', () => {
		expect(
			formFromTask({
				repeatAfter: 3,
				repeatMode: 'default',
				repeatCount: 4,
				repeatUntil: '2030-01-01T00:00:00Z'
			})
		).toMatchObject({
			end: 'count',
			count: 4
		});
		expect(formFromTask({ repeatAfter: 3, repeatMode: 'someday' }).kind).toBe('default');
		expect(formFromTask({ repeatAfter: 3, repeatMode: null }).kind).toBe('default');
	});

	it('a rule that ends both by count and by date keeps both, until another end is chosen', () => {
		const task = {
			repeatAfter: 1,
			repeatMode: 'default',
			repeatCount: 4,
			repeatUntil: '2030-01-01T12:00:00Z'
		};
		const form = formFromTask(task);
		expect(repeatPayload(form)).toMatchObject({
			repeatCount: 4,
			repeatUntil: expect.stringMatching(/^2030-01-01T/) as string
		});
		expect(repeatPayload({ ...form, end: 'never' })).toMatchObject({
			repeatCount: null,
			repeatUntil: null
		});
		expect(repeatPayload({ ...form, end: 'until' }).repeatCount).toBeNull();
	});

	it('only the weekly rule sends weekdays, and the interval is a whole number of at least 1', () => {
		const form = { ...emptyRepeat(), kind: 'monthly' as const, every: 0, weekdays: [1, 2] };
		expect(repeatPayload(form)).toMatchObject({ repeatAfter: 1, repeatWeekdays: null });
		expect(repeatPayload({ ...form, kind: 'weekly', every: 2.7 })).toMatchObject({
			repeatAfter: 2,
			repeatWeekdays: '1,2'
		});
		expect(repeatPayload({ ...form, end: 'count', count: 0 }).repeatCount).toBe(1);
	});

	it('says what is missing instead of guessing it', () => {
		const form = { ...emptyRepeat(), kind: 'weekly' as const, every: 1 };
		expect(repeatProblem(form)).toBeNull();
		for (const every of [null, 0, 2.5, 1001])
			expect(repeatProblem({ ...form, every }), String(every)).toMatch(/^tasks\.repeat\.badEvery/);
		expect(repeatProblem({ ...form, end: 'until', until: '' })).toBe('tasks.repeat.noUntil');
		expect(repeatProblem({ ...form, end: 'until', until: '2030-01-01' })).toBeNull();
		for (const count of [null, 0, 1.5, 100_001])
			expect(repeatProblem({ ...form, end: 'count', count }), String(count)).toMatch(
				/^tasks\.repeat\.badCount/
			);
		expect(repeatProblem({ ...form, end: 'count', count: 1 })).toBeNull();
		expect(repeatProblem({ ...form, kind: 'none', every: null, end: 'until', until: '' })).toBeNull();
	});

	it('weekday helpers', () => {
		expect(parseWeekdays('3,x,1,3,9')).toEqual([1, 3]);
		expect(toggleWeekday([1, 5], 3)).toEqual([1, 3, 5]);
		expect(toggleWeekday([1, 3, 5], 3)).toEqual([1, 5]);
		expect(weekdayName(1)).toBe('Mon');
		expect(weekdayName(7, 'long')).toBe('Sunday');
	});

	it('describes the rule, naming the weekdays and the end', () => {
		expect(describeRepeat({ repeatAfter: null })).toBe('');
		expect(describeRepeat({ repeatAfter: 2, repeatMode: 'weekly', repeatWeekdays: '1,3' })).toBe(
			'tasks.repeat.summary.weeklyOn:{"count":2,"days":"Mon, Wed"}'
		);
		expect(describeRepeat({ repeatAfter: 1, repeatMode: 'month_end', repeatCount: 3 })).toBe(
			'tasks.repeat.summary.monthEnd:{"count":1} · tasks.repeat.summary.left:{"count":3}'
		);
		expect(
			describeRepeat({ repeatAfter: 1, repeatMode: 'default', repeatUntil: '2030-01-01T00:00:00Z' })
		).toBe(
			'tasks.repeat.summary.daily:{"count":1} · tasks.repeat.summary.until:{"date":"D(2030-01-01T00:00:00Z)"}'
		);
	});
});
