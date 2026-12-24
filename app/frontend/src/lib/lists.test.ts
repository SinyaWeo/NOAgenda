import { beforeEach, describe, expect, it, vi } from 'vitest';

const answers = new Map<string, unknown>();
const asked: string[] = [];
vi.stubGlobal('localStorage', {
	getItem: () => null,
	setItem() {},
	removeItem() {},
	length: 0,
	key: () => null
});
vi.stubGlobal('fetch', async (url: string) => {
	const path = String(url)
		.replace(/^https?:\/\/[^/]+/, '')
		.replace(/^\/api/, '');
	asked.push(path);
	return new Response(JSON.stringify(answers.get(path) ?? []), {
		status: 200,
		headers: { 'content-type': 'application/json' }
	});
});

import { apiGetAll } from './api';
import { mergeTrash, readTrash, TRASH_PAGE } from './trash';

const rows = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: from + i }));

beforeEach(() => {
	answers.clear();
	asked.length = 0;
});

describe('apiGetAll', () => {
	it('reads pages until a short one, and takes nothing twice', async () => {
		answers.set('/tasks?projectId=3&limit=500&page=1', rows(1, 500));
		answers.set('/tasks?projectId=3&limit=500&page=2', rows(500, 500));
		answers.set('/tasks?projectId=3&limit=500&page=3', rows(1000, 7));
		const all = await apiGetAll('/tasks?projectId=3');
		expect(all).toHaveLength(1006);
		expect(all[1005].id).toBe(1006);
	});

	it('asks once for a short list', async () => {
		answers.set('/ideas?limit=500&page=1', rows(1, 2));
		await expect(apiGetAll('/ideas')).resolves.toHaveLength(2);
		expect(asked).toHaveLength(1);
	});
});

describe('the trash', () => {
	const at = (n: number) => new Date(Date.UTC(2026, 11, 24) - n * 1000).toISOString();
	const deleted = (from: number, count: number) =>
		rows(from, count).map((r) => ({ ...r, deletedAt: at(r.id) }));

	it('goes on after the last entry of the page before', async () => {
		answers.set('/trash', deleted(1, TRASH_PAGE));
		answers.set(
			`/trash?before=${encodeURIComponent(at(TRASH_PAGE))}&beforeId=${TRASH_PAGE}`,
			deleted(201, 5)
		);
		expect(await readTrash('/trash', 1)).toMatchObject({ more: true });
		const two = await readTrash('/trash', 2);
		expect([two.items.length, two.more]).toEqual([205, false]);
	});

	it('holds back what is older than the end of an unfinished part', () => {
		const merged = mergeTrash({ items: deleted(1, 3), more: true }, { items: deleted(2, 5), more: false });
		expect(merged.items.map((i) => i.id)).toEqual([1, 2, 2, 3, 3]);
		expect(merged.more).toBe(true);
		expect(mergeTrash({ items: [], more: false }, { items: deleted(1, 1), more: false }).more).toBe(false);
	});
});
