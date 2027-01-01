<script lang="ts">
	import { giveBack } from '#lib/draft.js';
	import PageTitle from '#lib/components/PageTitle.svelte';
	import { inRow } from '#lib/focus.js';
	import { showSaved } from '#lib/keep-control.js';
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { apiDeleteAuth, apiGetAll, apiGetAuth, apiPatchAuth, apiPostAuth, apiPutAuth } from '#lib/api.js';
	import { apiWriteQueued, isQueued } from '#lib/outbox.svelte.js';
	import { loadOnParamChange } from '#lib/param-loader.svelte.js';
	import { Alert, Button, ButtonGroup, Card, Checkbox, Input, Select } from 'flowbite-svelte';
	import {
		CheckCircleOutline,
		ClockOutline,
		CogOutline,
		ExclamationCircleOutline,
		ShareNodesOutline
	} from 'flowbite-svelte-icons';
	import BucketKanbanView from '#lib/components/views/BucketKanbanView.svelte';
	import TableView from '#lib/components/views/TableView.svelte';
	import GanttView from '#lib/components/views/GanttView.svelte';
	import CalendarView from '#lib/components/views/CalendarView.svelte';
	import MindmapView from '#lib/components/views/MindmapView.svelte';
	import DocumentsPanel from '#lib/components/DocumentsPanel.svelte';
	import ProjectIdeas from '#lib/components/views/ProjectIdeas.svelte';
	import type { Idea, IdeaTarget } from '#lib/types-misc.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { singleUserMode } from '#lib/appConfig.svelte.js';
	import { ancestors, liveProjects } from '#lib/project-tree.js';
	import { searchProjects } from '#lib/relation-search.js';
	import { announceRecurrence, cycleOf, statusFields } from '#lib/recurrence.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { convertIdea } from '#lib/convert-idea.js';
	import { errMessage } from '#lib/errors.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { formatTaskDate, isOverdue } from '#lib/dates.js';
	import { authSession, userTimeZone } from '#lib/auth.svelte.js';
	import type { KanbanBucket, NodeStatus, Project, RelationKind, Task, TaskRelation } from '#lib/types.js';
	import { PROJECT_RELATION_KINDS, projectRelationLabel } from '#lib/types-task.js';
	import ShowMore from '#lib/components/ShowMore.svelte';
	import { LIST_START } from '#lib/partial-list.js';
	import RelationsEditor from '#lib/components/RelationsEditor.svelte';
	import ArchivedNotice from '#lib/components/ArchivedNotice.svelte';

	type ProjectViewMode = 'list' | 'kanban' | 'table' | 'gantt' | 'calendar' | 'mindmap' | 'documents';
	const VIEWS: { id: ProjectViewMode; label: MessageKey }[] = [
		{ id: 'list', label: 'views.mode.list' },
		{ id: 'kanban', label: 'views.mode.kanban' },
		{ id: 'table', label: 'views.mode.table' },
		{ id: 'gantt', label: 'views.mode.gantt' },
		{ id: 'calendar', label: 'views.mode.calendar' },
		{ id: 'mindmap', label: 'views.mode.mindmap' },
		{ id: 'documents', label: 'documents.title' }
	];
	/** The views that show the task list loaded here (and so use its filters); calendar and mind map load their own. */
	const FILTERED_VIEWS: ProjectViewMode[] = ['list', 'kanban', 'table', 'gantt'];

	/** The views that can show the project's ideas next to its tasks. */
	const IDEA_VIEWS: ProjectViewMode[] = ['list', 'kanban', 'table', 'mindmap'];
	const SHOW_IDEAS_KEY = 'project-show-ideas';

	const viewMode = $derived<ProjectViewMode>(
		VIEWS.find((v) => v.id === page.url.searchParams.get('view'))?.id ?? 'list'
	);

	function setView(v: ProjectViewMode) {
		const params = new URLSearchParams(page.url.search);
		if (v === 'list') params.delete('view');
		else params.set('view', v);
		const qs = params.toString();
		goto(`${page.url.pathname}${qs ? `?${qs}` : ''}`, {
			replace: true
		});
	}

	let project = $state<Project | null>(null);
	let tasks = $state<Task[]>([]);
	let buckets = $state<KanbanBucket[]>([]);
	/** Every project the user can see: for the parent breadcrumb and the subproject list. */
	let allProjects = $state<Project[]>([]);
	const parents = $derived(project ? ancestors(allProjects, project.id) : []);
	// Subprojects archived themselves show only on the Archive page.
	const subprojects = $derived(
		project ? allProjects.filter((p) => p.parentId === project?.id && !p.isArchived) : []
	);
	/** Archived itself or inside an archived project: read-only until that one is restored (the backend refuses changes). */
	const archived = $derived(!!project?.archivedRoot);
	const canWrite = $derived(!archived && (project?.access === 'write' || project?.access === 'admin'));
	/** Project managers arrange the board; everyone else gets it read-only. */
	const canManageBuckets = $derived(!archived && project?.access === 'admin');
	/** Relations to other projects (blocks / blocked by / related ...); Managers and owners change them. */
	let relations = $state<TaskRelation[]>([]);
	const canEditRelations = $derived(!archived && project?.access === 'admin');
	let restoring = $state(false);
	const projectOverdue = $derived(project ? isOverdue(project, userTimeZone()) : false);
	let newTaskTitle = $state('');
	let addingTask = $state(false);
	let filterStatus = $state('');
	let filterPriority = $state('');
	/** Open ideas on this project that the viewer may see (own ones and ones shared with their teams). */
	let ideas = $state<Idea[]>([]);
	let showIdeas = $state(true);
	/** Ideas have no status or priority, so a filter leaves them out; null = no ideas in this view. */
	const visibleIdeas = $derived(showIdeas && !filterStatus && !filterPriority ? ideas : null);

	onMount(() => {
		try {
			if (localStorage.getItem(SHOW_IDEAS_KEY) === 'false') showIdeas = false;
		} catch (_) {}
	});

	function setShowIdeas(on: boolean) {
		showIdeas = on;
		try {
			localStorage.setItem(SHOW_IDEAS_KEY, String(on));
		} catch (_) {}
	}

	/** How many rows of the list are drawn (see `partial-list.ts`). */
	let listLimit = $state(LIST_START);
	const passesFilter = (t: Task) =>
		(!filterStatus || (t.status ?? 'open') === filterStatus) &&
		(!filterPriority || String(t.priority ?? 0) === filterPriority);
	const filteredTasks = $derived(tasks.filter(passesFilter));

	/** For the Gantt chart: the tasks with their subtasks, which have dates of their own. Read when it is opened. */
	let withSubtasks = $state<Task[] | null>(null);
	/** What the view shown now lists, before and after the filters above it. */
	const listed = $derived(viewMode === 'gantt' ? (withSubtasks ?? []) : tasks);
	const chartTasks = $derived((withSubtasks ?? []).filter(passesFilter));

	async function loadChart() {
		const id = page.params.id;
		try {
			const all = await apiGetAll<Task>(`/tasks?projectId=${id}&includeSubtasks=true`);
			if (id === page.params.id) withSubtasks = all;
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}
	$effect(() => {
		if (viewMode === 'gantt') void untrack(loadChart);
		else withSubtasks = null;
	});

	/** Read the tasks again after something was added or changed on the server. */
	async function reloadTasks() {
		const id = page.params.id;
		const [list] = await Promise.all([
			apiGetAll<Task>(`/tasks?projectId=${id}`),
			viewMode === 'gantt' ? loadChart() : undefined
		]);
		if (id === page.params.id) tasks = list;
	}

	async function loadProject(id: string, isStale: () => boolean) {
		newTaskTitle = '';
		const [p, t, b, all, rels, ids] = await Promise.all([
			apiGetAuth<Project>(`/projects/${id}`),
			apiGetAll<Task>(`/tasks?projectId=${id}`),
			apiGetAuth<KanbanBucket[]>(`/projects/${id}/buckets`).catch((): KanbanBucket[] => []),
			// Archived ones too, so an archived project still shows what is inside it (and its breadcrumb).
			apiGetAuth<Project[]>('/projects?includeArchived=true').catch((): Project[] => []),
			apiGetAuth<TaskRelation[]>(`/projects/${id}/relations`).catch((): TaskRelation[] => []),
			loadIdeas(id)
		]);
		if (isStale()) return; // navigated to another project meanwhile
		project = p;
		tasks = t;
		buckets = b;
		allProjects = all;
		relations = rels;
		ideas = ids;
	}

	async function loadIdeas(projectId: string): Promise<Idea[]> {
		const list = await apiGetAuth<Idea[]>(`/ideas?projectId=${projectId}`).catch((): Idea[] => []);
		return list.filter((i) => !i.done);
	}

	async function addIdea() {
		const text = newTaskTitle.trim();
		if (!text || addingTask) return;
		addingTask = true;
		newTaskTitle = '';
		try {
			const created = await apiPostAuth<Idea>('/ideas', { text, projectId: Number(page.params.id) });
			ideas = [created, ...ideas];
		} catch (e: unknown) {
			newTaskTitle = giveBack(text, newTaskTitle);
			showToast(errMessage(e, t('ideas.inProject.addFailed')), 'error');
		} finally {
			addingTask = false;
		}
	}

	async function setIdeaDone(idea: Idea) {
		try {
			await apiWriteQueued<Idea>('PUT', `/ideas/${idea.id}`, { done: true });
			ideas = ideas.filter((i) => i.id !== idea.id);
		} catch (e: unknown) {
			showToast(errMessage(e, t('ideas.saveFailed')), 'error');
		}
	}

	/** File an own idea under another project, or take it out of this one (null); it leaves this list. */
	async function moveIdea(idea: Idea, target: Project | null) {
		const from = Number(page.params.id);
		try {
			await apiPutAuth<Idea>(`/ideas/${idea.id}`, { projectId: target?.id ?? null });
			ideas = ideas.filter((i) => i.id !== idea.id);
			const message = target ? t('ideas.moved', { project: target.name ?? '' }) : t('ideas.unfiled');
			showToast(message, 'success', undefined, {
				label: t('common.undo'),
				run: async () => {
					try {
						await apiPutAuth<Idea>(`/ideas/${idea.id}`, { projectId: from });
						if (Number(page.params.id) === from) ideas = await loadIdeas(String(from));
					} catch (e: unknown) {
						showToast(errMessage(e, t('ideas.saveFailed')), 'error');
					}
				}
			});
		} catch (e: unknown) {
			showToast(errMessage(e, t('ideas.saveFailed')), 'error');
		}
	}

	/** Convert an own idea; a task lands in this project (and in `bucketId`, when it was dropped on the board). */
	async function convertOwnIdea(idea: Pick<Idea, 'id'>, to: IdeaTarget, bucketId?: number) {
		const created = await convertIdea(idea.id, to);
		if (created) ideas = ideas.filter((i) => i.id !== idea.id);
		try {
			if (created && bucketId != null) await apiPutAuth<Task>(`/tasks/${created.id}`, { bucketId });
		} catch (e: unknown) {
			showToast(errMessage(e, t('views.toast.moveTaskFailed')), 'error');
		}
		if (to === 'task') await reloadTasks().catch(() => undefined);
	}

	const relationsUrl = () => `/projects/${page.params.id}/relations`;

	async function addRelation(relatedProjectId: number, kind: RelationKind): Promise<boolean> {
		try {
			await apiPostAuth(relationsUrl(), { relatedProjectId, kind });
			relations = await apiGetAuth<TaskRelation[]>(relationsUrl());
			return true;
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
			return false;
		}
	}

	async function deleteRelation(kind: RelationKind, relatedProjectId: number, fromId: number) {
		try {
			await apiDeleteAuth(`/projects/${fromId}/relations/${kind}/${relatedProjectId}`);
			relations = await apiGetAuth<TaskRelation[]>(relationsUrl());
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}

	/** Tasks saved elsewhere on the page (the Gantt chart): put the new versions in place. */
	function mergeTasks(updated: Task[]) {
		const byId = new Map(updated.map((u) => [u.id, u]));
		const merge = (list: Task[]) => list.map((t) => (byId.has(t.id) ? { ...t, ...byId.get(t.id) } : t));
		tasks = merge(tasks);
		if (withSubtasks) withSubtasks = merge(withSubtasks);
	}

	const bucketsUrl = () => `/projects/${page.params.id}/buckets`;

	async function moveTaskToBucket(taskId: number, bucketId: number) {
		try {
			const old = tasks.find((t) => t.id === taskId);
			const before = old?.status;
			const target = buckets.find((b) => b.id === bucketId)?.status;
			const updated = await apiPutAuth<Task>(`/tasks/${taskId}`, {
				bucketId,
				...cycleOf(old, target)
			});
			tasks = tasks.map((t) => (t.id === taskId ? updated : t));
			if (target) announceRecurrence(target, before, updated);
		} catch (e: unknown) {
			showToast(errMessage(e, t('views.toast.moveTaskFailed')), 'error');
		}
	}

	/**
	 * Run a bucket change, then refresh buckets and tasks (a status change moves tasks too). Failures show as a toast;
	 * returns whether it was saved.
	 */
	async function changeBuckets(fn: () => Promise<unknown>, failed: MessageKey): Promise<boolean> {
		let saved = true;
		try {
			await fn();
		} catch (e: unknown) {
			saved = false;
			showToast(errMessage(e, t(failed)), 'error');
		}
		await Promise.all([
			apiGetAuth<KanbanBucket[]>(bucketsUrl()).then((b) => (buckets = b)),
			reloadTasks()
		]).catch(() => undefined);
		return saved;
	}

	const createBucket = (title: string, status: NodeStatus) =>
		changeBuckets(() => apiPostAuth(bucketsUrl(), { title, status }), 'views.toast.bucketSaveFailed');
	const updateBucket = (id: number, data: { title?: string; limit?: number | null; status?: NodeStatus }) =>
		changeBuckets(() => apiPutAuth(`${bucketsUrl()}/${id}`, data), 'views.toast.bucketSaveFailed');
	const deleteBucket = (id: number) =>
		changeBuckets(() => apiDeleteAuth(`${bucketsUrl()}/${id}`), 'views.toast.bucketDeleteFailed');
	/** Swap with a neighbour, then renumber 0..n-1 so equal or gappy positions cannot break the order. */
	const reorderBucket = (id: number, direction: -1 | 1) =>
		changeBuckets(async () => {
			const list = [...buckets];
			const from = list.findIndex((b) => b.id === id);
			const to = from + direction;
			if (from < 0 || to < 0 || to >= list.length) return;
			[list[from], list[to]] = [list[to], list[from]];
			await Promise.all(
				list.flatMap((b, i) =>
					b.position === i ? [] : [apiPutAuth(`${bucketsUrl()}/${b.id}`, { position: i })]
				)
			);
		}, 'views.toast.bucketSaveFailed');

	/** Phones only: relations and subprojects are open. */
	let showExtras = $state(false);

	// Reloads when only the project id changes, not just on first mount.
	const pageLoad = loadOnParamChange(() => page.params.id ?? '', loadProject);

	/** Unarchive this project: it and everything inside become visible and editable again. */
	async function restoreProject() {
		if (!project || restoring) return;
		restoring = true;
		try {
			await apiPatchAuth(`/projects/${project.id}/unarchive`, {});
			project = await apiGetAuth<Project>(`/projects/${project.id}`);
			await reloadTasks();
			showToast(t('archive.restored'), 'success');
		} catch (e: unknown) {
			showToast(errMessage(e, t('archive.restoreFailed')), 'error');
		} finally {
			restoring = false;
		}
	}

	/** Give up the access that was given to the user by name. */
	async function leaveProject() {
		if (!project) return;
		const name = project.name ?? project.title ?? '';
		const ok = await confirmDialog(t('projects.leave.confirm', { name }), {
			confirmLabel: t('projects.leave.action')
		});
		if (!ok) return;
		try {
			await apiDeleteAuth(`/projects/${project.id}/users/${authSession.user?.id}`);
			showToast(t('projects.leave.done'), 'success');
			await goto('/projects');
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}

	async function quickAdd(e: SubmitEvent) {
		e.preventDefault();
		if (!canWrite) return addIdea(); // a reader may file ideas of their own here, but not add tasks
		const title = newTaskTitle.trim();
		if (!title || addingTask) return;
		addingTask = true;
		newTaskTitle = '';
		try {
			await apiPostAuth('/tasks', { title, project: { id: Number(page.params.id) } });
			// The task is there even if the list cannot be read again just now.
			await reloadTasks().catch((e: unknown) => showToast(errMessage(e), 'error'));
		} catch (e: unknown) {
			newTaskTitle = giveBack(title, newTaskTitle);
			showToast(errMessage(e, t('views.toast.addTaskFailed')), 'error');
		} finally {
			addingTask = false;
		}
	}

	async function updateTaskStatus(taskId: number, status: NodeStatus | null) {
		try {
			const old = tasks.find((t) => t.id === taskId);
			const before = old?.status;
			const updated = await apiWriteQueued<Task>('PUT', `/tasks/${taskId}`, statusFields(old, status));
			if (isQueued(updated)) {
				tasks = tasks.map((t) => (t.id === taskId ? { ...t, status } : t));
				return;
			}
			tasks = tasks.map((t) => (t.id === taskId ? updated : t));
			if (!announceRecurrence(status, before, updated)) showToast(t('views.toast.statusUpdated'), 'success');
		} catch (e: unknown) {
			showToast(errMessage(e, t('views.toast.statusFailed')), 'error');
		}
	}
</script>

{#if pageLoad.loading}
	<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
{:else if pageLoad.error}
	<Alert color="red">{pageLoad.error}</Alert>
{:else if project}
	<PageTitle title={project.name ?? project.title ?? ''} />
	<div>
		<div class="mb-6">
			{#if parents.length}
				<nav aria-label={t('projects.breadcrumb')} class="mb-1">
					<ol
						class="flex flex-wrap items-center gap-1 m-0 p-0 list-none text-sm text-gray-500 dark:text-gray-400"
					>
						{#each parents as parent (parent.id)}
							<li class="flex items-center gap-1">
								<a href="/projects/{parent.id}" class="hover:underline">{parent.name ?? parent.title}</a>
								<span aria-hidden="true">›</span>
							</li>
						{/each}
					</ol>
				</nav>
			{/if}
			<div class="flex items-center gap-3 flex-wrap">
				<h1 class="text-2xl font-bold text-gray-900 dark:text-white m-0">
					{project.name ?? project.title}
				</h1>
				{#if canWrite}
					<Button href="/projects/{project.id}/edit" color="light" size="sm">
						<CogOutline class="w-4 h-4 mr-1" />{t('views.project.settings')}
					</Button>
				{/if}
				<Button href="/projects/{project.id}/settings/activity" color="light" size="sm">
					<ClockOutline class="w-4 h-4 mr-1" />{t('activity.project.link')}
				</Button>
				{#if !singleUserMode.current && !archived && project.access === 'admin'}
					<Button href="/projects/{project.id}/settings/share" color="light" size="sm">
						<ShareNodesOutline class="w-4 h-4 mr-1" />{t('projects.share.link')}
					</Button>
				{/if}
				{#if !singleUserMode.current && project.canLeave}
					<Button color="light" size="sm" onclick={leaveProject}>{t('projects.leave.action')}</Button>
				{/if}
			</div>
			{#if project.owner}<p class="text-sm text-gray-500 dark:text-gray-400 mt-1 mb-0">
					{t('projects.ownedBy', { name: project.owner.name || project.owner.username })}
				</p>{/if}
			{#if project.startDate || project.dueDate}
				<p class="text-sm text-gray-500 dark:text-gray-400 mt-1 mb-0">
					{#if project.startDate}
						{t('projects.dates.start', { date: formatTaskDate(project.startDate, project.startHasTime) })}
					{/if}
					{#if project.startDate && project.dueDate}·{/if}
					{#if project.dueDate}
						<span
							class={projectOverdue ? 'font-semibold' : ''}
							data-status={projectOverdue ? 'overdue' : undefined}
						>
							{t('projects.dates.due', { date: formatTaskDate(project.dueDate, project.dueHasTime) })}
						</span>
					{/if}
				</p>
			{/if}
			{#if project.description}<p class="text-gray-500 dark:text-gray-400 mt-1 mb-0">
					{project.description}
				</p>{/if}
		</div>

		{#if project.archivedRoot}
			<ArchivedNotice
				node={project}
				root={project.archivedRoot}
				onRestore={project.access === 'admin' ? restoreProject : undefined}
				busy={restoring}
			/>
		{/if}

		{#if relations.length || canEditRelations || subprojects.length || canWrite}
			<!-- On phones the tasks come first: relations and subprojects open on demand. -->
			<button
				type="button"
				class="sm:hidden mb-4 bg-transparent border-0 p-0 min-h-6 text-sm text-primary-700 dark:text-primary-400 underline cursor-pointer"
				aria-expanded={showExtras}
				aria-controls="project-extras"
				onclick={() => (showExtras = !showExtras)}
			>
				{t(showExtras ? 'views.project.hideExtras' : 'views.project.showExtras', {
					count: relations.length + subprojects.length
				})}
			</button>
			<div id="project-extras" class={showExtras ? '' : 'max-sm:hidden'}>
				{#if relations.length || canEditRelations}
					<div class="mb-6 max-w-2xl">
						<RelationsEditor
							nodeId={project.id}
							{relations}
							kinds={PROJECT_RELATION_KINDS}
							search={async (q) => searchProjects(liveProjects(allProjects), q)}
							labelOf={projectRelationLabel}
							hrefOf={(id) => `/projects/${id}`}
							fallbackOf={(id) => t('projects.relations.fallback', { id })}
							texts={{
								title: 'projects.relations.title',
								empty: 'projects.relations.empty',
								remove: 'projects.relations.remove',
								selectPlaceholder: 'projects.relations.selectPlaceholder'
							}}
							canEdit={canEditRelations}
							onAdd={addRelation}
							onDelete={deleteRelation}
						/>
					</div>
				{/if}

				{#if subprojects.length || canWrite}
					<div class="flex flex-wrap items-center gap-2 mb-6 text-sm">
						<span class="font-medium text-gray-700 dark:text-gray-300">{t('projects.sub.title')}:</span>
						{#each subprojects as sub (sub.id)}
							<a href="/projects/{sub.id}" class="text-primary-700 dark:text-primary-400 hover:underline">
								{sub.name ?? sub.title}
							</a>
						{:else}
							<span class="text-gray-500 dark:text-gray-400">{t('projects.sub.empty')}</span>
						{/each}
						{#if canWrite}
							<Button href="/projects/new?parentId={project.id}" color="light" size="xs">
								{t('projects.sub.new')}
							</Button>
						{/if}
					</div>
				{/if}
			</div>
		{/if}

		{#if !archived}
			<form onsubmit={quickAdd} class="flex flex-wrap gap-2 mb-6 w-full md:w-1/2">
				<Input
					type="text"
					bind:value={newTaskTitle}
					placeholder={t(canWrite ? 'views.project.addPlaceholder' : 'views.project.ideaPlaceholder')}
					aria-label={t(canWrite ? 'views.project.addPlaceholder' : 'views.project.ideaPlaceholder')}
					maxlength={255}
					class="basis-full sm:basis-0 sm:flex-1"
				/>
				{#if canWrite}
					<Button type="submit" disabled={addingTask || !newTaskTitle.trim()}>
						{addingTask ? t('views.project.adding') : t('views.project.addTask')}
					</Button>
				{/if}
				<Button type="button" color="light" disabled={addingTask || !newTaskTitle.trim()} onclick={addIdea}>
					{t('ideas.inProject.add')}
				</Button>
			</form>
		{/if}

		<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-3">
			{t('views.project.tasksHeading')}
		</h2>

		<div class="flex items-center gap-4 mb-4 flex-wrap">
			<ButtonGroup class="max-w-full overflow-x-auto *:shrink-0 *:whitespace-nowrap *:ring-primary-700!">
				{#each VIEWS as v (v.id)}
					<Button
						size="sm"
						color={viewMode === v.id ? 'primary' : 'light'}
						aria-pressed={viewMode === v.id}
						{@attach inRow(viewMode === v.id)}
						onclick={() => setView(v.id)}
					>
						{t(v.label)}
					</Button>
				{/each}
			</ButtonGroup>
			{#if IDEA_VIEWS.includes(viewMode)}
				<Checkbox
					checked={showIdeas}
					onchange={(e) => setShowIdeas((e.currentTarget as HTMLInputElement).checked)}
					class="text-sm"
				>
					{t('ideas.inProject.show')}
				</Checkbox>
			{/if}
		</div>

		{#if FILTERED_VIEWS.includes(viewMode)}
			<div class="flex items-center gap-3 mb-4 flex-wrap">
				<span class="text-sm font-medium text-gray-700 dark:text-gray-300">{t('views.project.filter')}</span>
				<Select
					placeholder=""
					size="sm"
					bind:value={filterStatus}
					class="w-auto"
					aria-label={t('common.field.status')}
				>
					<option value="">{t('views.project.allStatuses')}</option>
					<option value="open">{t('common.status.open')}</option>
					<option value="in_progress">{t('common.status.in_progress')}</option>
					<option value="done">{t('common.status.done')}</option>
				</Select>
				<Select
					placeholder=""
					size="sm"
					bind:value={filterPriority}
					class="w-auto"
					aria-label={t('common.field.priority')}
				>
					<option value="">{t('views.project.allPriorities')}</option>
					{#each [1, 2, 3, 4, 5] as p (p)}
						<option value={String(p)}>{t(`common.priority.${p}` as MessageKey)}</option>
					{/each}
				</Select>
				{#if filterStatus || filterPriority}
					<Button
						size="sm"
						color="light"
						onclick={() => {
							filterStatus = '';
							filterPriority = '';
						}}
					>
						{t('common.clear')}
					</Button>
				{/if}
				<span class="text-xs text-gray-500 dark:text-gray-400 ml-auto">
					{t('views.project.count', { shown: listed.filter(passesFilter).length, total: listed.length })}
				</span>
			</div>
		{/if}

		{#if visibleIdeas && (viewMode === 'list' || viewMode === 'table')}
			<ProjectIdeas
				ideas={visibleIdeas}
				onDone={setIdeaDone}
				onConvert={(idea, to) => convertOwnIdea(idea, to)}
				projects={liveProjects(allProjects).filter((p) => p.id !== project?.id)}
				onMove={moveIdea}
			/>
		{/if}

		{#if viewMode === 'kanban'}
			<BucketKanbanView
				tasks={filteredTasks}
				allTasks={tasks}
				{buckets}
				onMove={canWrite ? moveTaskToBucket : undefined}
				onClearStatus={canWrite ? (id) => updateTaskStatus(id, null) : undefined}
				onCreate={canManageBuckets ? createBucket : undefined}
				onUpdate={canManageBuckets ? updateBucket : undefined}
				onDelete={canManageBuckets ? deleteBucket : undefined}
				onReorder={canManageBuckets ? reorderBucket : undefined}
				ideas={visibleIdeas ?? undefined}
				onConvertIdea={canWrite
					? (ideaId, bucketId) => convertOwnIdea({ id: ideaId }, 'task', bucketId)
					: undefined}
			/>
		{:else if viewMode === 'table'}
			<TableView tasks={filteredTasks} />
		{:else if viewMode === 'gantt'}
			{#if withSubtasks}
				<GanttView tasks={chartTasks} onTasksChange={canWrite ? mergeTasks : undefined} />
			{:else}
				<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
			{/if}
		{:else if viewMode === 'calendar'}
			<CalendarView projectId={project.id} readOnly={!canWrite} />
		{:else if viewMode === 'documents'}
			<DocumentsPanel type="project" itemId={project.id} {canWrite} />
		{:else if viewMode === 'mindmap'}
			<MindmapView projectId={String(project.id)} ideas={showIdeas ? ideas : []} />
		{:else if tasks.length === 0}
			<div class="text-center py-12 text-gray-500 dark:text-gray-400">
				<CheckCircleOutline class="w-12 h-12 mx-auto mb-3" />
				<p>
					{#if !canWrite}
						{t('views.project.emptyArchived')}
					{:else}
						{t('views.project.emptyLead')}
						<a
							href="/tasks/create?projectId={project.id}"
							class="text-primary-700 dark:text-primary-400 underline hover:no-underline"
						>
							{t('views.project.emptyLink')}
						</a>.
					{/if}
				</p>
			</div>
		{:else if filteredTasks.length === 0}
			<p class="text-gray-500 dark:text-gray-400">{t('views.project.noMatch')}</p>
		{:else}
			<Card class="p-0 overflow-hidden max-w-none">
				{#each filteredTasks.slice(0, listLimit) as task, i (task.id)}
					<div
						class="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-4 py-3 {i < filteredTasks.length - 1
							? 'border-b border-gray-100 dark:border-gray-700'
							: ''}"
					>
						<a
							href="/tasks/{task.id}"
							class="basis-full sm:basis-0 sm:flex-1 truncate font-medium text-gray-800 dark:text-gray-200 hover:underline {task.status ===
							'done'
								? 'line-through text-gray-500 dark:text-gray-400'
								: ''}"
						>
							{task.title}
						</a>
						{#if task.priority}<span class="text-xs shrink-0" data-priority={task.priority}>
								{t(`common.priority.${task.priority}` as MessageKey)}
							</span>{/if}
						{#if task.dueDate}
							{const overdue = $derived(isOverdue(task, userTimeZone()))}
							<span
								class="text-xs shrink-0 flex items-center gap-0.5 {overdue
									? 'text-red-700 dark:text-red-400'
									: 'text-gray-500 dark:text-gray-400'}"
							>
								{#if overdue}<ExclamationCircleOutline class="w-3.5 h-3.5 shrink-0" aria-hidden="true" /><span
										class="sr-only"
									>
										{t('tasks.details.overdue')}
									</span>{/if}
								{formatTaskDate(task.dueDate, task.dueHasTime)}
							</span>
						{/if}
						<select
							class="text-xs rounded-full ps-2 pe-8 py-0.5 font-semibold border-0 cursor-pointer bg-transparent shrink-0"
							data-status={task.status}
							value={task.status ?? ''}
							disabled={!canWrite}
							onchange={(e) =>
								showSaved(
									e.currentTarget,
									updateTaskStatus(task.id, (e.currentTarget.value || null) as NodeStatus | null),
									() => task.status ?? ''
								)}
							aria-label={t('views.changeStatus')}
						>
							<option value="">{t('views.kanban.noStatus')}</option>
							<option value="open">{t('common.status.open')}</option>
							<option value="in_progress">{t('common.status.in_progress')}</option>
							<option value="done">{t('common.status.done')}</option>
						</select>
					</div>
				{/each}
			</Card>
			<ShowMore total={filteredTasks.length} bind:limit={listLimit} />
		{/if}
	</div>
{:else}
	<p>{t('views.project.notFound')}</p>
{/if}
