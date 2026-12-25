<script lang="ts">
	import { flowLabels } from '#lib/flow-labels.js';
	import { dragDistance, mapPointer } from '#lib/map-touch.js';
	import PageTitle from '#lib/components/PageTitle.svelte';
	import { onMount } from 'svelte';
	import { goto, snapshot } from '$app/navigation';
	import {
		ConnectionMode,
		SvelteFlow,
		Controls,
		Background,
		BackgroundVariant,
		Panel,
		type Node as FlowNode,
		type Edge
	} from '@xyflow/svelte';
	import '@xyflow/svelte/dist/style.css';
	import { authSession } from '#lib/auth.svelte.js';
	import { apiGetAuth } from '#lib/api.js';
	import {
		canDropOn,
		canMove,
		findDropTarget,
		firstTasks,
		flowNodeHref,
		flowNodeIdAt,
		ideaFlowNodes,
		isDependencyEdge,
		isIdeaNode,
		layoutForest,
		MAX_MAP_TASKS,
		NODE_W,
		permissionOf,
		projectOf,
		sortIdeasByProject,
		V_GAP,
		type ProjectFlowNode
	} from '#lib/mindmap.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { moveByDrop } from '#lib/move-node.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import type { Node as AppNode } from '#lib/types.js';
	import type { Idea } from '#lib/types-misc.js';
	import { MindmapDependencies } from '#lib/mindmap-dependencies.svelte.js';
	import DependencyPanel from '#lib/components/views/DependencyPanel.svelte';
	import MindmapIdeaNode from '#lib/components/views/MindmapIdeaNode.svelte';
	import MindmapProjectNode from '#lib/components/views/MindmapProjectNode.svelte';

	/** Ideas (with their project's name) and projects (with a button for their tasks) have their own components. */
	const nodeTypes = { idea: MindmapIdeaNode, project: MindmapProjectNode };

	let loading = $state(true);
	let error = $state('');

	let nodes = $state.raw<FlowNode[]>([]);
	let edges = $state.raw<Edge[]>([]);

	let projects: AppNode[] = [];
	let ideas: Idea[] = [];
	/** Tasks directly in each project, for the number on a closed one. */
	let stats: Record<number, { total: number } | undefined> = {};
	/** The projects whose tasks are shown, with those tasks: everything else is loaded only when it is opened. */
	const opened = new Map<number, { nodes: AppNode[]; total: number }>();
	const busy = new Set<number>();
	/** Every project and shown task by id, to work out which project (and permission) a node is in. */
	let byId = new Map<number, AppNode>();
	/** Laid-out positions, to put a node back when a drop is refused. */
	let home = new Map<string, { x: number; y: number }>();
	let loadSeq = 0;

	/** Going back to the map (after opening a task) shows it as it was left. */
	let restored: number[] = [];
	snapshot<number[]>({
		id: 'mindmap-open-projects',
		capture: () => [...opened.keys()],
		restore: (ids) => {
			restored = ids;
			if (!loading) void openAgain().then((some) => some && draw());
		}
	});

	const deps = new MindmapDependencies(
		() => byId,
		(depEdges) => (edges = [...edges.filter((e) => !isDependencyEdge(e)), ...depEdges])
	);

	/** A parent -> child line of the tree: not selectable or deletable (moving a node changes it). */
	function treeEdge(parentId: number | string, childId: number | string): Edge {
		return {
			id: `e-${parentId}-${childId}`,
			source: String(parentId),
			target: String(childId),
			selectable: false,
			deletable: false,
			focusable: false
		};
	}

	const permission = (id: number) => permissionOf(id, byId, authSession.user?.id);

	function toFlowNode(n: AppNode, x: number, y: number): FlowNode {
		const box = `width:${NODE_W}px;box-sizing:border-box;text-align:center;overflow:hidden;text-overflow:ellipsis;`;
		const label = n.name ?? n.title ?? t('views.mindmap.nodeFallback', { id: n.id });
		const common = {
			id: String(n.id),
			position: { x, y },
			width: NODE_W,
			// Removing things happens elsewhere; the Delete key must never drop a node from the map.
			deletable: false,
			// Nodes the user may not move (read-only projects) cannot be picked up at all.
			draggable: canMove(n, permission(n.id))
		};
		if (n.type === 'project') {
			const tasks = opened.get(n.id);
			return {
				...common,
				type: 'project',
				connectable: false,
				data: {
					label,
					total: tasks?.total ?? stats[n.id]?.total ?? 0,
					shown: tasks?.nodes.length ?? 0,
					open: !!tasks,
					busy: busy.has(n.id),
					onToggle: () => void toggle(n.id)
				},
				style:
					'background:#2563eb;color:#fff;border-radius:8px;padding:8px 14px;font-weight:600;border:none;font-size:12px;' +
					box
			} satisfies ProjectFlowNode;
		}
		return {
			...common,
			// Only tasks can wait for each other (drag from a task's bottom dot onto another task).
			connectable: true,
			data: { label },
			style:
				'background:#f3f4f6;color:#111;border-radius:6px;padding:6px 12px 14px;border:1px solid #d1d5db;' +
				box
		};
	}

	async function loadTasks(projectId: number): Promise<void> {
		const tree = await apiGetAuth<AppNode>(`/nodes/${projectId}/tree`);
		opened.set(projectId, firstTasks(tree.children ?? [], MAX_MAP_TASKS, true));
	}

	/** Load the projects and ideas, and again the tasks of the projects that are open. */
	async function loadGraph() {
		const seq = ++loadSeq;
		try {
			const [allProjects, counts, allIdeas] = await Promise.all([
				apiGetAuth<AppNode[]>('/nodes?type=project'),
				apiGetAuth<typeof stats>('/projects/stats').catch(() => ({})),
				apiGetAuth<Idea[]>('/ideas').catch((): Idea[] => []),
				...[...opened.keys()].map((id) => loadTasks(id).catch(() => void opened.delete(id)))
			]);
			if (seq !== loadSeq) return; // a newer change is loading the map again
			projects = allProjects;
			await openAgain();
			stats = counts;
			ideas = sortIdeasByProject(allIdeas.filter((i) => !i.done));
			draw();
		} catch (e: unknown) {
			error = errMessage(e, t('common.somethingWentWrong'));
		} finally {
			loading = false;
		}
	}

	/** Lay the loaded nodes out. The node `fixed` stays where it is on the screen, everything else moves around it. */
	function draw(fixed?: number) {
		byId = new Map([...projects, ...[...opened.values()].flatMap((o) => o.nodes)].map((n) => [n.id, n]));
		// Subprojects hang under their parent project (first), then the tasks.
		const byParent = new Map<number, AppNode[]>();
		for (const n of byId.values()) {
			if (n.parentId == null || !byId.has(n.parentId)) continue;
			if (!byParent.has(n.parentId)) byParent.set(n.parentId, []);
			byParent.get(n.parentId)?.push(n);
		}
		// A project is a root unless its parent project is on the map too (then it is drawn under it).
		const roots = projects.filter((p) => p.parentId == null || !byId.has(p.parentId));

		const graphNodes: FlowNode[] = [];
		const graphEdges: Edge[] = [];

		const childrenOf = (n: AppNode) => byParent.get(Number(n.id)) ?? [];
		const positions = layoutForest(roots, childrenOf, (n) => Number(n.id));
		const was = fixed === undefined ? undefined : nodes.find((n) => n.id === String(fixed))?.position;
		const now = fixed === undefined ? undefined : positions.get(fixed);
		if (was && now) {
			const [dx, dy] = [was.x - now.x, was.y - now.y];
			for (const [id, p] of positions) positions.set(id, { x: p.x + dx, y: p.y + dy });
		}

		// Emit nodes/edges in tree order; an edge is only drawn for children laid out directly
		// below this parent (cycles/duplicates are skipped by the layout).
		const emitted = new Set<number>();
		const walk = (n: AppNode) => {
			const id = Number(n.id);
			const pos = positions.get(id);
			if (!pos || emitted.has(id)) return;
			emitted.add(id);
			graphNodes.push(toFlowNode(n, pos.x, pos.y));
			for (const c of childrenOf(n)) {
				const cp = positions.get(Number(c.id));
				if (!cp || emitted.has(Number(c.id)) || Math.abs(cp.y - pos.y - V_GAP) > 0.5) continue;
				graphEdges.push(treeEdge(n.id, c.id));
				walk(c);
			}
		};
		roots.forEach(walk);

		home = new Map(graphNodes.map((n) => [n.id, n.position]));
		// Every open idea the user can see, in one column right of all trees, labelled with its project.
		const ideaNodes = ideaFlowNodes(
			ideas,
			positions.values(),
			t('ideas.inProject.mapHeader', { count: ideas.length }),
			true
		);
		nodes = [...graphNodes, ...ideaNodes];
		edges = graphEdges;
		void deps.load();
	}

	/** Show or hide a project's tasks. */
	async function toggle(projectId: number) {
		if (busy.has(projectId)) return;
		if (opened.delete(projectId)) return draw(projectId);
		busy.add(projectId);
		redraw(projectId);
		try {
			await loadTasks(projectId);
		} catch (e: unknown) {
			showToast(errMessage(e, t('views.toast.mindmapLoadFailed')), 'error');
		}
		busy.delete(projectId);
		draw(projectId);
	}

	/** Only this project's own node, in place. */
	function redraw(projectId: number) {
		const project = byId.get(projectId);
		if (!project) return;
		nodes = nodes.map((n) =>
			n.id === String(projectId) ? toFlowNode(project, n.position.x, n.position.y) : n
		);
	}

	/** Load the tasks of the projects that were open when the map was left; true when there were some. */
	async function openAgain(): Promise<boolean> {
		const ids = restored.filter((id) => !opened.has(id) && projects.some((p) => p.id === id));
		restored = [];
		await Promise.all(ids.map((id) => loadTasks(id).catch(() => undefined)));
		return ids.length > 0;
	}

	function putBack(id: string) {
		const pos = home.get(id);
		if (pos) nodes = nodes.map((n) => (n.id === id ? { ...n, position: pos } : n));
	}

	const drag = dragDistance();

	async function handleNodeDragStop({
		targetNode,
		nodes: draggedNodes,
		event
	}: {
		targetNode: FlowNode | null;
		nodes: FlowNode[];
		event: MouseEvent | TouchEvent;
	}) {
		if (!drag.moved(event)) return;
		// `targetNode` is the node that was dragged; the new parent is the node it was dropped on.
		const movedNode = targetNode ?? draggedNodes[0];
		if (!movedNode) return;
		const parent = findDropTarget(
			movedNode,
			nodes.filter((n) => !isIdeaNode(n))
		);
		if (!parent) return; // just repositioned, not dropped on anything
		if (edges.some((e) => !isDependencyEdge(e) && e.source === parent.id && e.target === movedNode.id))
			return; // already its parent
		const nodeId = Number(movedNode.id);
		const newParentId = Number(parent.id);
		if (!canDropOn(permission(newParentId))) {
			const project = projectOf(newParentId, byId);
			showToast(t('views.mindmap.readOnlyTarget', { project: project?.name ?? parent.id }), 'error');
			putBack(movedNode.id);
			return;
		}
		const moved = byId.get(nodeId);
		const target = byId.get(newParentId);
		if (!moved || !target) return;
		if (!(await moveByDrop(moved, target, loadGraph))) return putBack(movedNode.id);
		// A task put on a closed project would vanish into it: open that one.
		const project = projectOf(newParentId, byId);
		if (project && moved.type === 'task' && !opened.has(project.id))
			opened.set(project.id, { nodes: [], total: 0 });
		await loadGraph(); // the map as the server has it now
	}

	/**
	 * Double-clicking a project, task or idea opens it. Runs in the capture phase: the pane's zoom handler
	 * would otherwise take a double-click on a node that cannot be dragged and zoom in instead.
	 */
	function openNode(event: MouseEvent) {
		if ((event.target as HTMLElement | null)?.closest('button')) return; // two quick clicks on "show the tasks"
		const id = flowNodeIdAt(event.target);
		const href = id === null ? null : flowNodeHref(id, byId);
		if (!href) return;
		event.stopPropagation();
		void goto(href);
	}

	onMount(async () => {
		if (authSession.status === 'unauthenticated') {
			goto('/user/login');
			return;
		}
		await loadGraph();
	});
</script>

<PageTitle title={t('views.mindmap.title')} />

<div class="flex flex-col h-full">
	<div class="flex items-center gap-3 px-6 py-4 border-b border-gray-200 dark:border-gray-700">
		<h1 class="text-2xl font-bold text-gray-900 dark:text-white">
			{t('views.mindmap.title')}
		</h1>
		<span class="text-sm text-gray-500 dark:text-gray-400">
			{t('views.mindmap.subtitle')}
		</span>
	</div>

	{#if loading}
		<div class="flex flex-1 items-center justify-center text-gray-500 dark:text-gray-400">
			{t('common.loading')}
		</div>
	{:else if error}
		<div class="flex flex-1 items-center justify-center text-red-700 dark:text-red-400">
			{error}
		</div>
	{:else if nodes.length === 0}
		<div class="flex flex-1 items-center justify-center flex-col gap-3 text-gray-500 dark:text-gray-400">
			<p class="text-lg">{t('views.mindmap.noProjects')}</p>
			<a href="/projects" class="text-primary-700 dark:text-primary-400 hover:underline text-sm">
				{t('views.mindmap.createProject')}
			</a>
		</div>
	{:else}
		<div {@attach mapPointer} class="flex-1" style="height:calc(100dvh - 80px)">
			<SvelteFlow
				bind:nodes
				bind:edges
				{nodeTypes}
				ariaLabelConfig={flowLabels()}
				fitView
				fitViewOptions={{ padding: 0.1, maxZoom: 1 }}
				minZoom={0.05}
				ondblclickcapture={openNode}
				onnodedragstart={({ event }) => drag.start(event)}
				onnodedragstop={handleNodeDragStop}
				connectionRadius={60}
				connectionMode={ConnectionMode.Loose}
				clickConnect={false}
				selectNodesOnDrag={false}
				nodeDragThreshold={0}
				isValidConnection={deps.isValidConnection}
				onbeforeconnect={deps.onbeforeconnect}
				onbeforedelete={deps.onbeforedelete}
				onselectionchange={deps.onselectionchange}
			>
				<Controls />
				{#if deps.selectedDependency}
					<Panel position="top-right">
						<DependencyPanel
							label={deps.label(deps.selectedDependency)}
							removable={deps.selectedRemovable}
							onremove={() => deps.selectedDependency && deps.remove(deps.selectedDependency)}
						/>
					</Panel>
				{/if}
				<Background variant={BackgroundVariant.Dots} gap={20} size={1} />
			</SvelteFlow>
		</div>
	{/if}
</div>
