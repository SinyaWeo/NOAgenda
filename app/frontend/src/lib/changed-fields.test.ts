import { describe, expect, it } from 'vitest';
import { changedFields } from './changed-fields';

describe('changedFields', () => {
	it('returns only what differs from the loaded form', () => {
		const loaded = { name: 'A', description: 'old', on: false };
		expect(changedFields(loaded, { ...loaded, name: 'B' })).toEqual({ name: 'B' });
		expect(changedFields(loaded, { ...loaded, description: '', on: true })).toEqual({
			description: '',
			on: true
		});
		expect(changedFields(loaded, { ...loaded })).toEqual({});
	});
});
