import { describe, expect, it } from 'vitest';
import {
	cleanCriteria,
	criteriaFromParams,
	criteriaToQuery,
	describeCriteria,
	needsClientDueFilter
} from './filters';

const TZ = 'Europe/Prague';
const NOW = new Date('2026-03-10T14:30:00Z'); // Tue 10 Mar 2026, 15:30 in Prague
const q = (c: Parameters<typeof criteriaToQuery>[0]) => Object.fromEntries(criteriaToQuery(c, TZ, NOW));

describe('criteriaToQuery', () => {
	it('sends nothing for empty criteria', () => {
		expect(q({})).toEqual({});
	});

	it('maps the plain fields', () => {
		expect(q({ status: 'open', priority: 3, projectId: 7, search: '  rent ', hideDone: true })).toEqual({
			status: 'open',
			priority: '3',
			projectId: '7',
			includeSubtasks: 'true',
			search: 'rent',
			excludeDone: 'true'
		});
	});

	it('keeps priority 0 (it is a value, not "unset")', () => {
		expect(q({ priority: 0 })).toEqual({ priority: '0' });
	});

	it('overdue: the API’s overdue rule, finished tasks excluded', () => {
		expect(q({ due: 'overdue' })).toEqual({ overdue: 'true', excludeDone: 'true' });
	});

	it('today: the whole day in the profile zone, whatever zone the browser is in', () => {
		expect(q({ due: 'today' })).toEqual({
			dueAfter: '2026-03-09T23:00:00.000Z',
			dueBefore: '2026-03-10T22:59:59.999Z'
		});
		const tokyo = criteriaToQuery({ due: 'today' }, 'Asia/Tokyo', new Date('2026-03-10T16:00:00Z'));
		expect(tokyo.get('dueAfter')).toBe('2026-03-10T15:00:00.000Z'); // already the 11th there
	});

	it('week and month: today through the end of day 7 / 30, across a clock change', () => {
		expect(q({ due: 'week' }).dueBefore).toBe('2026-03-17T22:59:59.999Z');
		expect(q({ due: 'month' }).dueBefore).toBe('2026-04-09T21:59:59.999Z');
	});

	it('"no due date" has no server parameter and is filtered by the caller', () => {
		expect(q({ due: 'none' })).toEqual({});
		expect(needsClientDueFilter({ due: 'none' })).toBe(true);
		expect(needsClientDueFilter({ due: 'week' })).toBe(false);
		expect(needsClientDueFilter({})).toBe(false);
	});
});

describe('criteriaFromParams', () => {
	const from = (query: string) => criteriaFromParams(new URLSearchParams(query));

	it('reads a search and a due preset from a link', () => {
		expect(from('search=%20dig+bed%20&due=overdue')).toEqual({ search: 'dig bed', due: 'overdue' });
	});

	it('leaves out what is empty, unknown or meant for something else, and cuts a long text', () => {
		expect(from('search=+&due=someday&filter=3&view=table')).toEqual({});
		expect(from(`search=${'x'.repeat(150)}`).search).toHaveLength(100);
	});
});

describe('cleanCriteria', () => {
	it('drops empty values so the backend (which rejects unknown keys) only gets real ones', () => {
		expect(
			cleanCriteria({
				status: undefined,
				priority: Number.NaN,
				projectId: null as never,
				search: '   ',
				hideDone: false
			})
		).toEqual({});
	});

	it('keeps meaningful values, including priority 0, and trims the search', () => {
		expect(cleanCriteria({ priority: 0, search: ' x ', due: 'week', hideDone: true, projectId: 4 })).toEqual({
			priority: 0,
			search: 'x',
			due: 'week',
			hideDone: true,
			projectId: 4
		});
	});
});

describe('describeCriteria', () => {
	it('is empty without criteria', () => {
		expect(describeCriteria(null)).toEqual([]);
		expect(describeCriteria({})).toEqual([]);
	});

	it('gives one readable chip per restriction', () => {
		const chips = describeCriteria({ status: 'open', due: 'week', hideDone: true, search: 'rent' });
		expect(chips).toHaveLength(4);
		expect(chips.join(' ')).toMatch(/rent/);
		expect(chips).toContain('Due: next 7 days');
	});

	it('names the project, and says when it is gone', () => {
		const names = new Map([[7, 'Garden']]);
		const nameOf = (id: number) => names.get(id) ?? null;
		expect(describeCriteria({ projectId: 7 }, nameOf)).toEqual(['Project: Garden']);
		expect(describeCriteria({ projectId: 8 }, nameOf)).toEqual(['Project: no longer available']);
		// Not loaded (or offline) is not the same as deleted.
		expect(describeCriteria({ projectId: 8 })).toEqual(['Project #8']);
	});
});
