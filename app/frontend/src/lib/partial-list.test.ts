import { describe, expect, it } from 'vitest';
import { takeFromGroups } from './partial-list.js';

describe('takeFromGroups', () => {
	const groups = [
		{ name: 'a', tasks: [1, 2, 3] },
		{ name: 'b', tasks: [4, 5] },
		{ name: 'c', tasks: [6] }
	];

	it('takes the first tasks across the groups and drops groups nothing is left for', () => {
		expect(takeFromGroups(groups, 4)).toEqual([
			{ name: 'a', tasks: [1, 2, 3] },
			{ name: 'b', tasks: [4] }
		]);
		expect(takeFromGroups(groups, 3)).toEqual([groups[0]]);
	});

	it('keeps everything that fits', () => {
		expect(takeFromGroups(groups, 6)).toEqual(groups);
		expect(takeFromGroups([], 6)).toEqual([]);
	});
});
