import { apiGetAuth } from '#lib/api.js';
import type { ProjectNameOf } from '#lib/filters.js';
import type { Project } from '#lib/types.js';

/** id -> name of the projects the user can see (for labelling tasks with their project). */
export async function loadProjectNames(): Promise<Record<number, string>> {
	try {
		const projects = await apiGetAuth<Project[]>('/projects');
		return Object.fromEntries(projects.map((p) => [p.id, p.name ?? p.title ?? '']));
	} catch {
		return {}; // labels are decoration: never fail the page over them
	}
}

/** Names for saved filters: archived projects too (their tasks can still be listed), null for one that is gone. */
export async function loadFilterProjects(): Promise<ProjectNameOf> {
	try {
		const projects = await apiGetAuth<Project[]>('/projects?includeArchived=true');
		const names = new Map(projects.map((p) => [p.id, p.name ?? '']));
		return (id) => names.get(id) ?? null;
	} catch {
		return () => undefined; // not known is not the same as deleted
	}
}
