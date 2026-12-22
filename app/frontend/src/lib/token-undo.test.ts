import { describe, expect, it } from 'vitest';
import { undoQuery, undoSummary } from './token-undo';

describe('undoQuery', () => {
	it('asks for a span in seconds, or for everything', () => {
		expect(undoQuery('hour')).toBe('?within=3600');
		expect(undoQuery('week')).toBe('?within=604800');
		expect(undoQuery('all')).toBe('');
	});
});

describe('undoSummary', () => {
	it('counts each outcome', () => {
		expect(
			undoSummary([
				{ entryId: 1, status: 'done' },
				{ entryId: 2, status: 'done' },
				{ entryId: 3, status: 'skip', reason: 'changed_since' },
				{ entryId: 4, status: 'failed', message: 'No' },
				{ entryId: 5, status: 'stopped' }
			])
		).toEqual({ done: 2, skipped: 1, failed: 1, stopped: 1 });
	});
});
