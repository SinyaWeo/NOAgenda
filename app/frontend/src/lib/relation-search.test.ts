import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn<(path: string) => Promise<unknown>>();
vi.mock('#lib/api.js', () => ({ apiGetAuth: (path: string) => get(path) }));

import { searchProjects, searchTasks } from './relation-search.js';
import type { Project } from './types.js';

const task = (id: number, projectId: number | null, more = {}) => ({
	id,
	title: `T${id}`,
	projectId,
	...more
});

describe('searchTasks', () => {
	const answers: Record<string, unknown> = {};
	beforeEach(() => {
		get.mockReset();
		get.mockImplementation(async (path) => {
			for (const [start, answer] of Object.entries(answers)) if (path.startsWith(start)) return answer;
			throw new Error('404');
		});
		for (const k of Object.keys(answers)) delete answers[k];
		answers['/projects'] = [{ id: 7, name: 'Garden' }];
	});
	const asked = () => get.mock.calls.map(([path]) => path).find((p) => p.startsWith('/tasks?')) ?? '';

	it('asks the server for a short list and groups it, personal tasks first', async () => {
		answers['/tasks?'] = [task(1, 7), task(2, null)];
		const groups = await searchTasks('wat er');
		expect(groups.map((g) => [g.label, g.options])).toEqual([
			[expect.any(String), [{ id: 2, label: 'T2 (#2)' }]],
			['Garden', [{ id: 1, label: 'T1 (#1)' }]]
		]);
		const q = new URLSearchParams(asked().split('?')[1]);
		expect([q.get('search'), q.get('limit')]).toEqual(['wat er', '30']);
		// Only so many are listed: the closest titles must be among them.
		expect(q.get('sort')).toBe('relevance');
	});

	it('starts with the tasks changed last', async () => {
		answers['/tasks?'] = [];
		await searchTasks('');
		expect(asked()).toContain('sort=updatedAt&order=DESC');
		expect(asked()).not.toContain('search=');
	});

	it('finds a task by its number, but not an archived or unknown one', async () => {
		const ids = async (q: string) => (await searchTasks(q)).flatMap((g) => g.options.map((o) => o.id));
		answers['/tasks?'] = [task(3, null), task(12, null)];
		answers['/tasks/12'] = task(12, null);
		expect(await ids('#12')).toEqual([12, 3]);
		answers['/tasks?'] = [];
		answers['/tasks/12'] = task(12, null, { archivedRoot: { id: 12 } });
		expect(await ids('12')).toEqual([]);
		expect(await ids('99')).toEqual([]);
	});
});

describe('searchProjects', () => {
	const project = (id: number, name: string, parentId: number | null = null) =>
		({ id, name, parentId }) as Project;

	it('narrows the loaded projects, keeping the ones above a match', () => {
		const all = [project(1, 'House'), project(2, 'Garden', 1), project(3, 'Work')];
		expect(searchProjects(all, 'gar')[0].options.map((o) => o.id)).toEqual([1, 2]);
		expect(searchProjects(all, '')[0].options).toHaveLength(3);
	});
});
