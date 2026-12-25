import { apiGetAuth } from '#lib/api.js';
import { t } from '#lib/i18n/index.js';
import { groupByProject } from '#lib/project-groups.js';
import { loadProjectNames } from '#lib/project-names.js';
import { filterProjectTree } from '#lib/project-tree.js';
import type { Project, Task } from '#lib/types.js';
import type { RelationCandidateGroup } from '#lib/types-task.js';

const MAX_FOUND = 30;

/**
 * Tasks to link to: those matching the text (or with that number, "#12"), or for an empty text the ones changed last.
 * Grouped like the Tasks view, personal ones first.
 */
export async function searchTasks(query: string): Promise<RelationCandidateGroup[]> {
	const q = new URLSearchParams({ limit: String(MAX_FOUND) });
	if (query) q.set('search', query);
	// The closest titles first: only so many are shown, and an exact one must be among them.
	q.set('sort', query ? 'relevance' : 'updatedAt');
	q.set('order', 'DESC');
	const number = /^#?(\d+)$/.exec(query)?.[1];
	const [found, byNumber, names] = await Promise.all([
		apiGetAuth<Task[]>(`/tasks?${q}`),
		// No such task, or not one the user can see: then there is just nothing to offer.
		number ? apiGetAuth<Task>(`/tasks/${number}`).catch(() => null) : null,
		loadProjectNames()
	]);
	// Archived tasks are not offered, as in the lists.
	const tasks =
		byNumber && !byNumber.archivedRoot
			? [byNumber, ...found.filter((task) => task.id !== byNumber.id)]
			: found;
	return groupByProject(tasks, names).map((g) => ({
		key: g.projectId ?? 'personal',
		label: g.projectId != null ? g.name : t('views.tasks.noProject'),
		options: g.tasks.map((task) => ({ id: task.id, label: `${task.title} (#${task.id})` }))
	}));
}

/** Projects whose name contains the text, out of the ones already loaded, indented as a tree. */
export function searchProjects(projects: Project[], query: string): RelationCandidateGroup[] {
	const options = filterProjectTree(projects, query).map(({ project, depth }) => ({
		id: project.id,
		label: `${'\u00a0\u00a0\u00a0'.repeat(depth)}${project.name ?? project.title ?? ''}`
	}));
	return [{ key: 'projects', label: null, options }];
}
