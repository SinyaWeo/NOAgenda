import type { Edge, Node as FlowNode } from '@xyflow/svelte';
import { dependencyKey, type DependencyData, type TaskDependency } from './dependencies';
import type { Node as AppNode, Permission } from './types';
import type { Idea } from './types-misc';

export const NODE_W = 170;
export const H_GAP = 30;
export const V_GAP = 120;

/**
 * Tidy-tree layout for a forest. Every subtree gets its own horizontal span (so siblings and
 * neighbouring roots never overlap) and each parent is centred over its children.
 * Returns top-left positions keyed by id. Already-visited ids (cycles/duplicates) are skipped.
 */
export function layoutForest<T>(
	roots: T[],
	childrenOf: (item: T) => T[],
	getId: (item: T) => number,
	maxRowWidth = 1800
): Map<number, { x: number; y: number }> {
	const positions = new Map<number, { x: number; y: number }>();
	const seen = new Set<number>();

	type Tree = { item: T; kids: Tree[]; width: number; depth: number };
	const kidsWidthOf = (kids: Tree[]) =>
		kids.reduce((s, k) => s + k.width, 0) + H_GAP * Math.max(0, kids.length - 1);
	const build = (item: T): Tree => {
		seen.add(getId(item));
		const kids: Tree[] = [];
		for (const c of childrenOf(item)) if (!seen.has(getId(c))) kids.push(build(c));
		return {
			item,
			kids,
			width: Math.max(NODE_W, kidsWidthOf(kids)),
			depth: 1 + Math.max(0, ...kids.map((k) => k.depth))
		};
	};

	const place = (tree: Tree, left: number, top: number) => {
		positions.set(getId(tree.item), { x: left + (tree.width - NODE_W) / 2, y: top });
		let cursor = left + (tree.width - kidsWidthOf(tree.kids)) / 2;
		for (const k of tree.kids) {
			place(k, cursor, top + V_GAP);
			cursor += k.width + H_GAP;
		}
	};

	// Roots flow left to right and wrap onto a new row once the row would exceed maxRowWidth;
	// each row starts below the deepest tree of the previous row.
	const trees: Tree[] = [];
	for (const root of roots) if (!seen.has(getId(root))) trees.push(build(root));

	let left = 0;
	let top = 0;
	let rowDepth = 0;
	for (const tree of trees) {
		if (left > 0 && left + tree.width > maxRowWidth) {
			top += rowDepth * V_GAP + V_GAP / 2;
			left = 0;
			rowDepth = 0;
		}
		place(tree, left, top);
		left += tree.width + H_GAP * 2;
		rowDepth = Math.max(rowDepth, tree.depth);
	}
	return positions;
}

/**
 * The node a dragged node was dropped ON, if any.
 *
 * Svelte Flow's `onnodedragstop` reports the node that was dragged (its `targetNode` is NOT the
 * node under the pointer), so "drop onto another node to re-parent" has to be worked out from
 * geometry: the first other node whose box contains the centre of the dragged node.
 */
export function findDropTarget(moved: FlowNode, all: FlowNode[]): FlowNode | null {
	const size = (n: FlowNode) => ({
		w: n.measured?.width ?? n.width ?? 150,
		h: n.measured?.height ?? n.height ?? 40
	});
	const m = size(moved);
	const cx = moved.position.x + m.w / 2;
	const cy = moved.position.y + m.h / 2;
	return (
		all.find((n) => {
			if (n.id === moved.id) return false;
			const s = size(n);
			return cx >= n.position.x && cx <= n.position.x + s.w && cy >= n.position.y && cy <= n.position.y + s.h;
		}) ?? null
	);
}

/** How many tasks of one project a map draws at first: thousands of nodes freeze the page. */
export const MAX_MAP_TASKS = 200;

/**
 * The first `max` tasks of a loaded tree (`GET /nodes/:id/tree`), each before its subtasks, and how many there are.
 * With `skipProjects`, subprojects and everything in them are left out (on a map that shows them on their own).
 */
export function firstTasks(
	children: readonly AppNode[],
	max: number,
	skipProjects = false
): { nodes: AppNode[]; total: number } {
	const nodes: AppNode[] = [];
	const seen = new Set<number>();
	let total = 0;
	const walk = (list: readonly AppNode[]) => {
		for (const n of list) {
			if (seen.has(n.id) || (skipProjects && n.type === 'project')) continue;
			seen.add(n.id);
			const isTask = n.type === 'task';
			// Subprojects always stay: they are few, and what is below them needs them.
			if (!isTask || total < max) nodes.push(n);
			if (isTask) total++;
			walk(n.children ?? []);
		}
	};
	walk(children);
	return { nodes, total };
}

/** A project on the map of all projects (node type `project`, drawn by `MindmapProjectNode.svelte`). */
export type ProjectFlowNode = FlowNode<
	{
		label: string;
		/** Its tasks: how many there are and how many are drawn while `open`. */
		total: number;
		shown: number;
		open: boolean;
		busy: boolean;
		onToggle: () => void;
	},
	'project'
>;

/** Flow ids of the project's ideas (and their column header), kept apart from node ids of the tree. */
export const IDEA_NODE = 'idea-';
export const IDEA_HEADER = `${IDEA_NODE}header`;
export const isIdeaNode = (n: Pick<FlowNode, 'id'>) => n.id.startsWith(IDEA_NODE);
/** Vertical distance between two idea cards in the column. */
export const IDEA_GAP = 64;

/**
 * Positions of the ideas column, to the right of the laid-out tree: the header level with the
 * top of the tree, then one idea under the other.
 */
export function ideaColumn(
	tree: Iterable<{ x: number; y: number }>,
	count: number
): { header: { x: number; y: number }; items: { x: number; y: number }[] } {
	let maxX = 0;
	let minY = 0;
	let first = true;
	for (const p of tree) {
		maxX = first ? p.x : Math.max(maxX, p.x);
		minY = first ? p.y : Math.min(minY, p.y);
		first = false;
	}
	const x = maxX + NODE_W + H_GAP * 3;
	return {
		header: { x, y: minY },
		items: Array.from({ length: count }, (_, i) => ({ x, y: minY + (i + 1) * IDEA_GAP }))
	};
}

/** Ideas for a map of several projects: those in no project first, then grouped by project name (stable within). */
export function sortIdeasByProject(ideas: Idea[]): Idea[] {
	return [...ideas].sort((a, b) => {
		if (!a.project || !b.project) return (a.project ? 1 : 0) - (b.project ? 1 : 0);
		return a.project.name.localeCompare(b.project.name) || a.project.id - b.project.id;
	});
}

/** An idea card (node type `idea`, drawn by `MindmapIdeaNode.svelte`). */
export type IdeaFlowNode = FlowNode<{ text: string; fullText: string; project?: string }, 'idea'>;

/**
 * The ideas column right of the tree: a header (`headerLabel`) and one card per idea, none of them movable,
 * linkable or selectable. `withProject` puts each idea's project name on its card (for a map of several projects).
 */
export function ideaFlowNodes(
	ideas: Idea[],
	treePositions: Iterable<{ x: number; y: number }>,
	headerLabel: string,
	withProject: boolean
): FlowNode[] {
	if (!ideas.length) return [];
	const col = ideaColumn(treePositions, ideas.length);
	const fixed = { width: NODE_W, deletable: false, draggable: false, connectable: false, selectable: false };
	const box = `width:${NODE_W}px;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;`;
	return [
		{
			...fixed,
			id: IDEA_HEADER,
			position: col.header,
			data: { label: headerLabel },
			style: 'background:transparent;border:none;font-weight:600;color:#b45309;' + box
		},
		...ideas.map((idea, i): IdeaFlowNode => ({
			...fixed,
			id: `${IDEA_NODE}${idea.id}`,
			type: 'idea',
			position: col.items[i],
			data: {
				text: idea.text.split('\n', 1)[0],
				fullText: idea.text,
				project: withProject ? idea.project?.name : undefined
			},
			style:
				'background:#fffbeb;color:#111;border-radius:6px;padding:6px 12px;border:1px dashed #f59e0b;font-size:12px;text-align:center;' +
				box
		}))
	];
}

/** The part of a DOM element `flowNodeIdAt` needs (duck-typed, so it also runs outside a browser). */
type Closest = { closest?: (selector: string) => { dataset: DOMStringMap } | null };

/** The id of the map node an event happened on (its element or anything inside it), or null off the nodes. */
export function flowNodeIdAt(target: EventTarget | null): string | null {
	return (target as Closest | null)?.closest?.('.svelte-flow__node')?.dataset.id ?? null;
}

/** Where opening a map node leads: its project or task page, or the idea on the Ideas page; null for anything else. */
export function flowNodeHref(id: string, byId: Map<number, AppNode>): string | null {
	if (id === IDEA_HEADER) return null;
	if (id.startsWith(IDEA_NODE)) return `/ideas#idea-${id.slice(IDEA_NODE.length)}`;
	const node = byId.get(Number(id));
	if (node?.type === 'project') return `/projects/${node.id}`;
	if (node?.type === 'task') return `/tasks/${node.id}`;
	return null;
}

/** The project a node belongs to (itself for a project), or null for a personal task tree. Cycle-safe. */
export function projectOf(id: number, byId: Map<number, AppNode>): AppNode | null {
	const seen = new Set<number>();
	let cur = byId.get(id);
	while (cur && !seen.has(cur.id)) {
		if (cur.type === 'project') return cur;
		seen.add(cur.id);
		cur = cur.parentId == null ? undefined : byId.get(cur.parentId);
	}
	return null;
}

/**
 * The current user's permission on a node, as far as the client can tell: the project's `access`,
 * or for a personal task tree `admin` when they created its top task and `write` otherwise (assignee).
 * The server re-checks every change; this only keeps the UI from offering moves it would refuse.
 */
export function permissionOf(
	id: number,
	byId: Map<number, AppNode>,
	userId: number | undefined
): Permission | null {
	const project = projectOf(id, byId);
	if (project) return project.access ?? null;
	// No project above it: find the top task of this personal tree (unknown if a parent is not loaded).
	let top = byId.get(id);
	const seen = new Set<number>();
	while (top && top.parentId != null) {
		if (seen.has(top.id)) return null;
		seen.add(top.id);
		top = byId.get(top.parentId);
	}
	if (!top) return null;
	return top.createdBy != null && top.createdBy === userId ? 'admin' : 'write';
}

/** Moving a project needs Manager (admin) rights on it; moving a task needs write. */
export function canMove(node: Pick<AppNode, 'type'>, permission: Permission | null): boolean {
	return node.type === 'project' ? permission === 'admin' : permission === 'write' || permission === 'admin';
}

/** Something can be placed under a node only with write access to it. */
export function canDropOn(permission: Permission | null): boolean {
	return permission === 'write' || permission === 'admin';
}

/** Mind map edges that stand for dependencies (not for the tree) have ids starting with this. */
export const DEPENDENCY_EDGE = 'dep-';
export const isDependencyEdge = (e: Pick<Edge, 'id'>) => e.id.startsWith(DEPENDENCY_EDGE);

/** The dependency a mind map edge stands for, if it is a dependency edge. */
export function dependencyOfEdge(edgeId: string, data: DependencyData): TaskDependency | null {
	if (!edgeId.startsWith(DEPENDENCY_EDGE)) return null;
	const key = edgeId.slice(DEPENDENCY_EDGE.length);
	return data.dependencies.find((d) => dependencyKey(d) === key) ?? null;
}

/** May the user remove this dependency? They need write access to every task the relation rows hang on. */
export function canRemove(d: TaskDependency, editable: ReadonlySet<number>): boolean {
	return d.rows.every((r) => editable.has(r.taskId));
}

/**
 * Edges for the dependencies between nodes on the map: dashed arrows from the task that has to finish first
 * to the task that waits (styled by `.dep-edge` in app.css; `.dep-broken` when the dates contradict it).
 * Only the user's removable ones can be deleted; tree edges stay untouchable.
 */
export function dependencyEdges(
	data: DependencyData,
	shown: ReadonlySet<number>,
	opts: { broken: (d: TaskDependency) => boolean; label: (d: TaskDependency) => string }
): Edge[] {
	const editable = new Set(data.editable);
	return data.dependencies
		.filter((d) => shown.has(d.fromId) && shown.has(d.toId))
		.map((d) => {
			const broken = opts.broken(d);
			return {
				id: DEPENDENCY_EDGE + dependencyKey(d),
				source: String(d.fromId),
				target: String(d.toId),
				class: broken ? 'dep-edge dep-broken' : 'dep-edge',
				markerEnd: {
					type: 'arrowclosed',
					color: broken ? '#ef4444' : '#3b82f6',
					// In pixels, so the arrowhead keeps its size when a selected edge gets a thicker line.
					markerUnits: 'userSpaceOnUse',
					width: 28,
					height: 28
				},
				selectable: true,
				focusable: true,
				deletable: canRemove(d, editable),
				ariaLabel: opts.label(d),
				zIndex: 1
			} satisfies Edge;
		});
}
