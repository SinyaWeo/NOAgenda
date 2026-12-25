import { describe, expect, it } from 'vitest';
import type { Project } from '#lib/types.js';
import {
	ancestors,
	descendantIds,
	filterProjectTree,
	liveProjects,
	projectDeadline,
	projectOptions,
	projectTree
} from './project-tree.js';

const p = (id: number, parentId: number | null = null): Project =>
	({ id, type: 'project', name: `P${id}`, parentId, createdAt: '', updatedAt: '' }) as Project;

describe('project tree', () => {
	// 1 > 2 > 3, 1 > 4, 5; 6 sits under 99, which the user cannot see
	const projects = [p(5), p(3, 2), p(1), p(2, 1), p(4, 1), p(6, 99)];

	it('orders projects as a tree, siblings in list order, unknown parents at the top', () => {
		expect(projectTree(projects).map((r) => [r.project.id, r.depth])).toEqual([
			[5, 0],
			[1, 0],
			[2, 1],
			[3, 2],
			[4, 1],
			[6, 0]
		]);
	});

	it('keeps projects in a parent loop instead of dropping them', () => {
		expect(projectTree([p(1, 2), p(2, 1)]).map((r) => r.project.id)).toEqual([1, 2]);
	});

	it('finds everything below a project', () => {
		expect([...descendantIds(projects, 1)].sort()).toEqual([2, 3, 4]);
		expect(descendantIds(projects, 3).size).toBe(0);
	});

	it('leaves out archived projects and everything inside them', () => {
		const list = [...projects.map((x) => (x.id === 2 ? { ...x, isArchived: true } : x)), p(7, 3)];
		expect(liveProjects(list).map((x) => x.id)).toEqual([5, 1, 4, 6]);
	});

	it('lists the visible parents top first', () => {
		expect(ancestors(projects, 3).map((x) => x.id)).toEqual([1, 2]);
		expect(ancestors(projects, 6)).toEqual([]);
	});

	it('indents select options by depth', () => {
		expect(projectOptions([p(1), p(2, 1)]).map((o) => o.label)).toEqual(['P1', '   P2']);
	});
});

describe('projectDeadline', () => {
	const dated = (id: number, parentId: number | null, dueDate?: string, dueHasTime = false): Project =>
		({ ...p(id, parentId), dueDate, dueHasTime }) as Project;

	it('is the strictest due date of the project and the ones above it', () => {
		const list = [
			dated(1, null, '2030-01-10T12:00:00Z'),
			dated(2, 1, '2030-01-20T12:00:00Z'),
			dated(3, 2),
			dated(4, null)
		];
		expect(projectDeadline(list, 3, 'UTC')).toEqual({
			date: '2030-01-10T12:00:00Z',
			hasTime: false,
			projectId: 1
		});
		expect(projectDeadline(list, 4, 'UTC')).toBeNull();
		expect(projectDeadline(list, 99, 'UTC')).toBeNull();
	});

	it('a timed deadline beats a whole day on the same day', () => {
		const list = [dated(1, null, '2030-01-10T12:00:00Z'), dated(2, 1, '2030-01-10T15:00:00Z', true)];
		expect(projectDeadline(list, 2, 'UTC')?.projectId).toBe(2);
	});
});

describe('filterProjectTree', () => {
	const named = (id: number, name: string, parentId: number | null = null): Project =>
		({ id, type: 'project', name, parentId, createdAt: '', updatedAt: '' }) as Project;
	const projects = [named(1, 'Work'), named(2, 'Website', 1), named(3, 'Přehled', 2), named(4, 'Home')];

	it('keeps everything for an empty query', () => {
		expect(filterProjectTree(projects, '  ').map((r) => r.project.id)).toEqual([1, 2, 3, 4]);
	});

	it('keeps the matches and the projects above them, in tree order', () => {
		expect(filterProjectTree(projects, 'preh').map((r) => [r.project.id, r.depth])).toEqual([
			[1, 0],
			[2, 1],
			[3, 2]
		]);
		expect(filterProjectTree(projects, 'HOME').map((r) => r.project.id)).toEqual([4]);
		expect(filterProjectTree(projects, 'nothing')).toEqual([]);
	});
});
