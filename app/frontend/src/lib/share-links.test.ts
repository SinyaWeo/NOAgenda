import { describe, expect, it } from 'vitest';
import { expiryFromDay, expiryRange, sharedTree, shareUrl, taskCounts, tokenFromHash } from './share-links';
import type { SharedNode, SharedView } from './types-misc';

const n = (id: number, parentId: number | null, over: Partial<SharedNode> = {}): SharedNode => ({
	id,
	parentId,
	type: 'task',
	title: `T${id}`,
	description: null,
	status: 'open',
	priority: null,
	startDate: null,
	startHasTime: false,
	dueDate: null,
	dueHasTime: false,
	percentDone: null,
	isArchived: false,
	position: 0,
	...over
});

describe('shareUrl', () => {
	it('points at the frontend page with the token in the fragment (never sent to a server)', () => {
		expect(shareUrl('nos_abc', 'https://noa.example/')).toBe('https://noa.example/shared#nos_abc');
	});
	it('reads the token back from the fragment', () => {
		expect(tokenFromHash(new URL(shareUrl('nos_abc', 'https://noa.example')).hash)).toBe('nos_abc');
		expect(tokenFromHash('')).toBe('');
		expect(tokenFromHash('#%E0%A4%A')).toBe('');
	});
});

describe('expiryFromDay', () => {
	it('is the last moment of the day in the given zone', () => {
		const now = new Date('2026-06-30T12:00:00Z');
		expect(expiryFromDay('2026-12-31', 'Europe/Prague', now)).toBe('2026-12-31T22:59:59.999Z');
		expect(expiryFromDay('2026-07-01', 'UTC', now)).toBe('2026-07-01T23:59:59.999Z');
	});
	it('takes today, as it is in the given zone, but no day before it', () => {
		const now = new Date('2026-06-30T23:30:00Z'); // already 1 July in Prague
		expect(expiryFromDay('2026-06-30', 'UTC', now)).toBe('2026-06-30T23:59:59.999Z');
		expect(() => expiryFromDay('2026-06-30', 'Europe/Prague', now)).toThrow('must be in the future');
		expect(expiryRange('Europe/Prague', now).min).toBe('2026-07-01');
	});
	it('refuses a year with too many digits instead of making something that never expires', () => {
		const now = new Date('2026-06-30T12:00:00Z');
		for (const day of ['202666-01-01', '+202666-01-01', '2201-01-01', 'soon'])
			expect(() => expiryFromDay(day, 'UTC', now), day).toThrow('end of 2200');
	});
	it('no day means no expiry', () => {
		expect(expiryFromDay('', 'UTC')).toBeUndefined();
	});
});

describe('sharedTree', () => {
	const view = (nodes: SharedNode[], rootId = 1): SharedView => ({
		rootId,
		nodes,
		documents: [],
		truncated: false,
		expiresAt: null
	});

	it('nests children under the root, subprojects first, then by position', () => {
		const tree = sharedTree(
			view([
				n(1, null, { type: 'project' }),
				n(2, 1, { position: 2 }),
				n(3, 1, { position: 1 }),
				n(4, 1, { type: 'project', position: 9 }),
				n(5, 3)
			])
		);
		expect(tree?.children.map((c) => c.id)).toEqual([4, 3, 2]);
		expect(tree?.children[1].children.map((c) => c.id)).toEqual([5]);
	});

	it('is null without the root', () => {
		expect(sharedTree(view([n(2, 1)]))).toBeNull();
	});

	it('counts done tasks at any depth', () => {
		const tree = sharedTree(
			view([
				n(1, null, { type: 'project' }),
				n(2, 1, { status: 'done' }),
				n(3, 2),
				n(4, 1, { type: 'project' })
			])
		);
		expect(taskCounts(tree!)).toEqual({ done: 1, total: 2 });
	});
});
