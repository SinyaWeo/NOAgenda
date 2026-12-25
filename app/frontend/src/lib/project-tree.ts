import { earliestDeadline } from '#lib/dates.js';
import { fold } from '#lib/fold.js';
import type { Project, ProjectDeadline } from '#lib/types.js';

/** What the tree needs to know about a project. */
type TreeProject = Pick<Project, 'id' | 'parentId' | 'name' | 'title'>;

/** A project with how deep it sits below the top of the list (0: top level or parent not visible). */
export interface ProjectTreeRow<P extends TreeProject = Project> {
	project: P;
	depth: number;
}

/**
 * Projects ordered as a tree: each project followed by its subprojects, at any depth. Siblings keep
 * their order in `projects`. A project whose parent is not in the list (not shared with the user,
 * archived and left out, ...) counts as top level. Cycle-safe.
 */
export function projectTree<P extends TreeProject>(projects: P[]): ProjectTreeRow<P>[] {
	const ids = new Set(projects.map((p) => p.id));
	const children = new Map<number | null, P[]>();
	for (const p of projects) {
		const parent = p.parentId != null && ids.has(p.parentId) ? p.parentId : null;
		children.set(parent, [...(children.get(parent) ?? []), p]);
	}
	const out: ProjectTreeRow<P>[] = [];
	const seen = new Set<number>();
	const walk = (parent: number | null, depth: number) => {
		for (const p of children.get(parent) ?? []) {
			if (seen.has(p.id)) continue;
			seen.add(p.id);
			out.push({ project: p, depth });
			walk(p.id, depth + 1);
		}
	};
	walk(null, 0);
	// A loop of parents with no way in from the top: list those projects at the top level.
	for (const p of projects) if (!seen.has(p.id)) out.push({ project: p, depth: 0 });
	return out;
}

/** The ids of every project below `id` (not `id` itself). */
export function descendantIds(projects: Project[], id: number): Set<number> {
	const out = new Set<number>();
	let frontier = [id];
	while (frontier.length) {
		const next = projects
			.filter((p) => p.parentId != null && frontier.includes(p.parentId) && !out.has(p.id) && p.id !== id)
			.map((p) => p.id);
		for (const n of next) out.add(n);
		frontier = next;
	}
	return out;
}

/** Those that are neither archived nor inside an archived project: nothing can be put into (or related to) the others. */
export function liveProjects(projects: Project[]): Project[] {
	const archived = new Set(projects.filter((p) => p.isArchived).map((p) => p.id));
	return projects.filter(
		(p) => !archived.has(p.id) && !ancestors(projects, p.id).some((a) => archived.has(a.id))
	);
}

/** The visible projects above `id`, top first (stops where a parent is not in the list). */
export function ancestors(projects: Project[], id: number): Project[] {
	const byId = new Map(projects.map((p) => [p.id, p]));
	const out: Project[] = [];
	let parent = byId.get(byId.get(id)?.parentId ?? -1);
	while (parent && parent.id !== id && !out.includes(parent)) {
		out.unshift(parent);
		parent = byId.get(parent.parentId ?? -1);
	}
	return out;
}

/**
 * `projectTree` narrowed to the projects whose name contains `query` (case and accents ignored), plus the
 * projects above each match so the match keeps its place. An empty query keeps everything.
 */
export function filterProjectTree(projects: Project[], query: string): ProjectTreeRow[] {
	const rows = projectTree(projects);
	const q = fold(query.trim());
	if (!q) return rows;
	const keep = new Set<number>();
	for (const { project } of rows) {
		if (!fold(project.name ?? project.title ?? '').includes(q)) continue;
		keep.add(project.id);
		for (const a of ancestors(projects, project.id)) keep.add(a.id);
	}
	return rows.filter((r) => keep.has(r.project.id));
}

/** Options for a project `<select>`, in tree order with each level indented. */
export function projectOptions(projects: TreeProject[]): { id: number; label: string }[] {
	return projectTree(projects).map(({ project, depth }) => ({
		id: project.id,
		label: `${'   '.repeat(depth)}${project.name ?? project.title ?? ''}`
	}));
}

/**
 * The deadline that applies inside project `id`: the strictest due date of it and the visible projects above it
 * (the same rule as the API's `projectDeadline` on tasks), or null when none of them has one.
 */
export function projectDeadline(projects: Project[], id: number, timeZone: string): ProjectDeadline | null {
	const self = projects.find((p) => p.id === id);
	const chain = self ? [self, ...ancestors(projects, id)] : [];
	return earliestDeadline(
		chain.flatMap((p) => (p.dueDate ? [{ date: p.dueDate, hasTime: !!p.dueHasTime, projectId: p.id }] : [])),
		timeZone
	);
}
