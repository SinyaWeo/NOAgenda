import { describe, expect, it } from 'vitest';
import { diffDaysKey } from './calendar';
import {
	cascade,
	chartRange,
	datesFor,
	dragSpan,
	MAX_CHART_DAYS,
	spanOf,
	violated,
	withoutCircles,
	type Span
} from './gantt';
import { linkProblem, wouldCycle, type TaskDependency } from './dependencies';

const TZ = 'Europe/Prague';
const dep = (fromId: number, toId: number): TaskDependency => ({
	fromId,
	toId,
	rows: [{ taskId: fromId, kind: 'blocks', relatedTaskId: toId }]
});
const span = (start: string, end: string): Span => ({ start, end });

describe('spanOf', () => {
	it('uses the calendar days of the profile zone, with either date alone as a one-day bar', () => {
		// 23:30 UTC on Dec 1 is already Dec 2 in Prague.
		expect(
			spanOf(
				{ id: 1, startDate: '2026-12-01T23:30:00Z', startHasTime: true, dueDate: '2026-12-04T12:00:00Z' },
				TZ
			)
		).toEqual(span('2026-12-02', '2026-12-04'));
		expect(spanOf({ id: 1, dueDate: '2026-12-04T11:00:00Z' }, TZ)).toEqual(span('2026-12-04', '2026-12-04'));
		expect(spanOf({ id: 1, startDate: '2026-12-04T11:00:00Z' }, TZ)).toEqual(
			span('2026-12-04', '2026-12-04')
		);
		expect(spanOf({ id: 1 }, TZ)).toBeNull();
	});

	it('puts swapped dates in order', () => {
		expect(spanOf({ id: 1, startDate: '2026-12-09T11:00:00Z', dueDate: '2026-12-04T11:00:00Z' }, TZ)).toEqual(
			span('2026-12-04', '2026-12-09')
		);
	});
});

describe('dragSpan', () => {
	const s = span('2026-12-28', '2027-01-02');
	it('moves the whole bar across a year end', () => {
		expect(dragSpan(s, 5, 'move')).toEqual(span('2027-01-02', '2027-01-07'));
		expect(dragSpan(s, -3, 'move')).toEqual(span('2026-12-25', '2026-12-30'));
	});
	it('resizes one end, never past the other', () => {
		expect(dragSpan(s, -2, 'start')).toEqual(span('2026-12-26', '2027-01-02'));
		expect(dragSpan(s, 30, 'start')).toEqual(span('2027-01-02', '2027-01-02'));
		expect(dragSpan(s, 3, 'end')).toEqual(span('2026-12-28', '2027-01-05'));
		expect(dragSpan(s, -30, 'end')).toEqual(span('2026-12-28', '2026-12-28'));
	});
});

describe('chartRange', () => {
	const today = '2026-12-01';
	const day = (key: string) => ({ start: key, end: key });

	it('covers all bars and today with a margin', () => {
		const r = chartRange([{ start: '2026-12-10', end: '2027-01-05' }, day('2026-11-20')], today);
		expect([r.from, r.to]).toEqual(['2026-11-13', '2027-01-19']);
		expect(chartRange([day('2026-12-24')], today).from).toBe('2026-11-24');
	});

	it('leaves a far date outside instead of drawing every day up to it', () => {
		const far = day('2199-01-01');
		const near = [day('2026-12-02'), day('2026-12-10'), day('2027-02-01')];
		const r = chartRange([...near, far], today);
		expect([r.from, r.to]).toEqual(['2026-11-24', '2027-02-15']);
		expect([...near, far].map(r.shows)).toEqual([true, true, true, false]);
	});

	it('cuts a bar that reaches far, and never draws more than the most', () => {
		const long = { start: '2026-12-02', end: '2199-01-01' };
		const r = chartRange([day('2026-12-01'), long], today);
		expect(r.shows(long)).toBe(true);
		expect(diffDaysKey(r.from, r.to)).toBeLessThan(MAX_CHART_DAYS);
		const both = chartRange([{ start: '1950-01-01', end: '2199-01-01' }, day(today), day(today)], today);
		expect(diffDaysKey(both.from, both.to) + 1).toBeLessThanOrEqual(MAX_CHART_DAYS);
	});

	it('shows a project of long ago, without today', () => {
		const r = chartRange([day('2015-03-01'), day('2015-04-01')], today);
		expect([r.from, r.to]).toEqual(['2015-02-22', '2015-04-15']);
	});

	it('a task alone in the far future is shown', () => {
		const r = chartRange([day('2199-01-01')], today);
		expect(r.shows(day('2199-01-01'))).toBe(true);
	});
});

describe('datesFor', () => {
	it('keeps the time of day of existing dates', () => {
		const task = {
			id: 7,
			startDate: '2026-12-01T08:15:00Z',
			startHasTime: true,
			dueDate: '2026-12-03T16:45:00Z',
			dueHasTime: true
		};
		expect(datesFor(task, span('2026-12-05', '2026-12-08'), TZ)).toEqual({
			id: 7,
			startDate: '2026-12-05T08:15:00.000Z',
			dueDate: '2026-12-08T16:45:00.000Z'
		});
	});

	it('a task with only a due date gets a start (a whole day) once it spans several days, and none for one day', () => {
		const task = { id: 7, dueDate: '2026-12-03T16:45:00Z', dueHasTime: true };
		expect(datesFor(task, span('2026-12-04', '2026-12-04'), TZ)).toEqual({
			id: 7,
			startDate: null,
			dueDate: '2026-12-04T16:45:00.000Z'
		});
		expect(datesFor(task, span('2026-12-01', '2026-12-03'), TZ)).toEqual({
			id: 7,
			startDate: '2026-12-01T12:00:00.000Z',
			dueDate: '2026-12-03T16:45:00.000Z'
		});
	});

	it('a task with only a start date gets a due date once it spans several days', () => {
		const task = { id: 7, startDate: '2026-12-03T09:00:00Z', startHasTime: true };
		expect(datesFor(task, span('2026-12-03', '2026-12-05'), TZ)).toEqual({
			id: 7,
			startDate: '2026-12-03T09:00:00.000Z',
			dueDate: '2026-12-05T12:00:00.000Z'
		});
	});
});

describe('cascade', () => {
	// 1 -> 2 -> 3, and 2 -> 4
	const deps = [dep(1, 2), dep(2, 3), dep(2, 4)];
	const spans = new Map<number, Span>([
		[1, span('2026-12-01', '2026-12-03')],
		[2, span('2026-12-05', '2026-12-06')],
		[3, span('2026-12-08', '2026-12-10')],
		[4, span('2026-12-20', '2026-12-21')]
	]);
	const all = new Set([1, 2, 3, 4]);

	it('pushes dependents down the chain by just enough, keeping their length', () => {
		const r = cascade(spans, deps, new Map([[1, span('2026-12-04', '2026-12-07')]]), all);
		expect(Object.fromEntries(r.moved)).toEqual({
			1: span('2026-12-04', '2026-12-07'),
			2: span('2026-12-08', '2026-12-09'),
			3: span('2026-12-10', '2026-12-12')
			// 4 still starts after 2 ends: untouched
		});
		expect(r.blocked).toEqual([]);
	});

	it('leaves dependents alone when there is room, and never pulls them earlier', () => {
		const r = cascade(spans, deps, new Map([[1, span('2026-11-20', '2026-11-22')]]), all);
		expect([...r.moved.keys()]).toEqual([1]);
	});

	it('reports dependents it may not move instead of moving them', () => {
		const r = cascade(spans, deps, new Map([[1, span('2026-12-04', '2026-12-07')]]), new Set([1, 3, 4]));
		expect([...r.moved.keys()]).toEqual([1]);
		expect(r.blocked).toEqual([2]);
	});

	it('skips dependents that are not on the chart', () => {
		const r = cascade(spans, [dep(1, 9), dep(1, 2)], new Map([[1, span('2026-12-05', '2026-12-06')]]), all);
		expect([...r.moved.keys()]).toEqual([1, 2]);
		expect(r.blocked).toEqual([]);
	});

	it('tasks in a circle (older data) do not push each other away, only what is outside it pushes and is pushed', () => {
		// 1 -> 2 <-> 3 -> 4: moving 1 used to send 2 and 3 decades ahead.
		const deps = [dep(1, 2), dep(2, 3), dep(3, 2), dep(3, 4)];
		const near = new Map<number, Span>([
			[1, span('2026-12-01', '2026-12-03')],
			[2, span('2026-12-04', '2026-12-05')],
			[3, span('2026-12-04', '2026-12-08')],
			[4, span('2026-12-09', '2026-12-09')]
		]);
		const first = cascade(near, deps, new Map([[1, span('2026-12-02', '2026-12-04')]]), all);
		expect(Object.fromEntries(first.moved)).toEqual({
			1: span('2026-12-02', '2026-12-04'),
			2: span('2026-12-05', '2026-12-06')
		});
		const inside = cascade(near, deps, new Map([[3, span('2026-12-05', '2026-12-09')]]), all);
		expect(Object.fromEntries(inside.moved)).toEqual({
			3: span('2026-12-05', '2026-12-09'),
			4: span('2026-12-10', '2026-12-10')
		});
		expect(inside.blocked).toEqual([]);
	});
});

describe('withoutCircles', () => {
	const left = (deps: TaskDependency[]) => withoutCircles(deps).map((d) => `${d.fromId}-${d.toId}`);

	it('keeps everything where nothing goes round, also when two ways lead to one task', () => {
		expect(left([dep(1, 2), dep(1, 3), dep(2, 4), dep(3, 4)])).toEqual(['1-2', '1-3', '2-4', '3-4']);
	});

	it('leaves out only the dependencies inside a circle, whatever the order they come in', () => {
		const deps = [dep(1, 2), dep(2, 3), dep(3, 4), dep(4, 2), dep(4, 5), dep(5, 6), dep(6, 5), dep(7, 7)];
		expect(left(deps)).toEqual(['1-2', '4-5']);
		expect(left([...deps].reverse())).toEqual(['4-5', '1-2']);
	});

	it('copes with a very long chain', () => {
		const chain = Array.from({ length: 20000 }, (_, i) => dep(i, i + 1));
		expect(withoutCircles(chain)).toHaveLength(20000);
		expect(withoutCircles([...chain, dep(20000, 0)])).toEqual([]);
	});
});

describe('violated and wouldCycle', () => {
	it('an arrow is broken when the dependent starts on or before the day its predecessor ends', () => {
		expect(violated(span('2026-12-01', '2026-12-03'), span('2026-12-04', '2026-12-05'))).toBe(false);
		expect(violated(span('2026-12-01', '2026-12-03'), span('2026-12-03', '2026-12-05'))).toBe(true);
	});

	it('finds loops through the chain', () => {
		const deps = [dep(1, 2), dep(2, 3)];
		expect(wouldCycle(deps, 3, 1)).toBe(true);
		expect(wouldCycle(deps, 2, 1)).toBe(true);
		expect(wouldCycle(deps, 1, 3)).toBe(false);
		expect(wouldCycle(deps, 4, 4)).toBe(true);
	});

	it('linkProblem names why a link is refused', () => {
		const data = { dependencies: [dep(1, 2), dep(2, 3)], editable: [1, 2, 3] };
		expect(linkProblem(data, 1, 1)).toBe('views.dependency.linkSelf');
		expect(linkProblem(data, 1, 2)).toBe('views.dependency.linkExists');
		expect(linkProblem(data, 3, 1)).toBe('views.dependency.linkCycle');
		expect(linkProblem(data, 1, 3)).toBeNull();
	});
});
