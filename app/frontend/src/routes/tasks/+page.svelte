<script lang="ts">
	import { inRow } from '#lib/focus.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { untrack } from 'svelte';
	import { onMount } from 'svelte';
	import { apiGetAll, apiGetAuth, apiPostAuth } from '#lib/api.js';
	import { apiWriteQueued, isQueued } from '#lib/outbox.svelte.js';
	import { getCurrentUser, userTimeZone } from '#lib/auth.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import {
		cleanCriteria,
		criteriaFromParams,
		criteriaToQuery,
		describeCriteria,
		needsClientDueFilter,
		type ProjectNameOf
	} from '#lib/filters.js';
	import { loadFilterProjects, loadProjectNames } from '#lib/project-names.js';
	import { projectOptions as treeOptions } from '#lib/project-tree.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { showToast } from '#lib/toast.svelte.js';
	import { cycleOf, announceRecurrence, statusFields } from '#lib/recurrence.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import type { FilterCriteria, NodeStatus, Project, SavedFilter, Task } from '#lib/types.js';
	import type { KanbanColumn, ProjectOption, TaskViewMode } from '#lib/types-views.js';
	import TaskListView from '#lib/components/views/TaskListView.svelte';
	import StatusKanbanView from '#lib/components/views/StatusKanbanView.svelte';
	import TableView from '#lib/components/views/TableView.svelte';
	import CalendarView from '#lib/components/views/CalendarView.svelte';
	import GanttView from '#lib/components/views/GanttView.svelte';
	import CriteriaEditor from '#lib/components/views/CriteriaEditor.svelte';
	import { Alert, Badge, Button, ButtonGroup, Checkbox, Input, Select } from 'flowbite-svelte';
	import {
		CheckCircleOutline,
		ChevronLeftOutline,
		ChevronRightOutline,
		PlusOutline
	} from 'flowbite-svelte-icons';

	let tasks = $state<Task[]>([]);
	let projectNames = $state<Record<number, string>>({});
	/** Names for the project of a filter; a function, so replaced as a whole. */
	let projectName = $state.raw<ProjectNameOf>(() => undefined);
	/** Projects the selected tasks can be moved to (the user may write there). */
	let moveTargets = $state<Project[]>([]);
	let loading = $state(true);
	let error = $state('');
	let sort = $state('createdAt');
	let order = $state<'ASC' | 'DESC'>('DESC');
	let currentPage = $state(1);
	const limit = 20;
	/** How many tasks match in all; the list and the table show them page by page. */
	let total = $state(0);
	const pages = $derived(Math.max(1, Math.ceil(total / limit)));

	// Saved filters / applied criteria
	let savedFilters = $state<SavedFilter[]>([]);
	let filtersLoaded = false;
	let criteria = $state<FilterCriteria>({});
	let selectedFilterId = $state('');
	let showRefine = $state(false);
	let draftCriteria = $state<FilterCriteria>({});
	let showSave = $state(false);
	let saveName = $state('');
	let saving = $state(false);
	let selected = $state<number[]>([]); // bulk selection (list view)
	let bulkBusy = $state(false);
	/** What the URL asked for when it was last applied (`urlKey`), and whether the view needs every task. */
	let appliedKey: string | undefined = undefined;
	let appliedWhole = false;
	let loadSeq = 0;

	const projectOptions = $derived<ProjectOption[]>(
		Object.entries(projectNames).map(([id, name]) => ({ id: Number(id), name }))
	);
	const chips = $derived(describeCriteria(criteria, projectName));
	/** Archived tasks (and tasks inside archived projects) are left out unless asked for (`?archived=1`). */
	const showArchived = $derived(page.url.searchParams.get('archived') === '1');

	const VIEWS: { id: TaskViewMode; label: MessageKey }[] = [
		{ id: 'list', label: 'views.mode.list' },
		{ id: 'kanban', label: 'views.mode.kanban' },
		{ id: 'table', label: 'views.mode.table' },
		{ id: 'gantt', label: 'views.mode.gantt' },
		{ id: 'calendar', label: 'views.mode.calendar' }
	];

	/** The closest matches of a search first; offered only while there is one. */
	const RELEVANCE: [string, MessageKey] = ['relevance', 'views.sort.relevance'];
	const SORT_FIELDS: [string, MessageKey][] = [
		['createdAt', 'common.field.created'],
		['dueDate', 'common.field.dueDate'],
		['priority', 'common.field.priority'],
		['title', 'common.field.title'],
		['status', 'common.field.status']
	];

	const sortFields = $derived(criteria.search ? [RELEVANCE, ...SORT_FIELDS] : SORT_FIELDS);
	/** The direction a first click gives where it is not the ascending one: the newest and the most urgent first. */
	const FIRST_ORDER: Record<string, 'ASC' | 'DESC'> = { createdAt: 'DESC', priority: 'DESC' };

	const KANBAN_COLS = $derived<KanbanColumn[]>([
		{ key: null, label: t('views.kanban.noStatus') },
		{ key: 'open', label: t('common.status.open') },
		{ key: 'in_progress', label: t('common.status.in_progress') },
		{ key: 'done', label: t('common.status.done') }
	]);

	const validViews = new Set<string>(['list', 'kanban', 'table', 'gantt', 'calendar']);
	const viewMode = $derived<TaskViewMode>(
		validViews.has(page.url.searchParams.get('view') ?? '')
			? (page.url.searchParams.get('view') as TaskViewMode)
			: 'list'
	);

	/** The board and the chart show all matching tasks (drawn in parts), not one page of them. */
	const whole = $derived(viewMode === 'kanban' || viewMode === 'gantt');

	/** Navigate to the same page with some query params changed (others, e.g. ?view=, are kept). */
	function setParams(changes: Record<string, string | null>) {
		const params = new URLSearchParams(page.url.searchParams.toString());
		for (const [k, v] of Object.entries(changes)) {
			if (v === null) params.delete(k);
			else params.set(k, v);
		}
		const qs = params.toString();
		goto(`${page.url.pathname}${qs ? `?${qs}` : ''}`, {
			replace: true,
			reset: false
		});
	}

	/** Switch "Show archived" (kept in the URL) and load the list again from its first page. */
	async function setShowArchived(on: boolean) {
		const params = new URLSearchParams(page.url.searchParams.toString());
		if (on) params.set('archived', '1');
		else params.delete('archived');
		const qs = params.toString();
		await goto(`${page.url.pathname}${qs ? `?${qs}` : ''}`, { replace: true, reset: false });
		currentPage = 1;
		await loadTasks();
	}

	function setView(v: TaskViewMode) {
		setParams({ view: v });
	}

	async function loadTasks() {
		const seq = ++loadSeq;
		loading = true;
		error = '';
		try {
			const q = criteriaToQuery(criteria, userTimeZone());
			if (showArchived) q.set('includeArchived', 'true');
			const counted = `/tasks/count?${q}`;
			if (sort === 'relevance' && !criteria.search) {
				sort = 'createdAt';
				order = 'DESC';
			}
			q.set('sort', sort);
			q.set('order', order);
			let rows: Task[];
			let found: number;
			if (whole || needsClientDueFilter(criteria)) {
				// No server parameter for "no due date": read them all and filter + page here.
				const undated = needsClientDueFilter(criteria);
				const all = (await apiGetAll<Task>(`/tasks?${q}`)).filter((t) => !undated || !t.dueDate);
				const start = (currentPage - 1) * limit;
				rows = whole ? all : all.slice(start, start + limit);
				found = all.length;
			} else {
				q.set('page', String(currentPage));
				q.set('limit', String(limit));
				const [list, count] = await Promise.all([
					apiGetAuth<Task[]>(`/tasks?${q}`),
					apiGetAuth<{ total: number }>(counted)
				]);
				rows = list;
				found = count.total;
			}
			if (seq !== loadSeq) return;
			total = found;
			if (currentPage > pages) {
				// The page is gone, e.g. a bulk change took its last tasks out of the filter: show the new last one.
				currentPage = pages;
				if (!whole) return await loadTasks();
			}
			tasks = rows;
			selected = []; // a new page or filter starts with nothing selected
		} catch (e: unknown) {
			if (seq === loadSeq) error = errMessage(e);
		} finally {
			if (seq === loadSeq) loading = false;
		}
	}

	function toggleSelected(id: number) {
		selected = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
	}

	/** Apply one change to every selected task, then reload (a repeating task may have moved on, etc.). */
	async function bulkUpdate(data: { status?: NodeStatus; priority?: number; parentId?: number | null }) {
		if (!selected.length || bulkBusy) return;
		bulkBusy = true;
		const count = selected.length;
		try {
			// Which cycle of each repeating task is meant: sent twice, it completes only that one.
			const cycles = tasks.flatMap((task) => {
				const cycle = selected.includes(task.id) ? cycleOf(task, data.status) : {};
				return 'cycleDue' in cycle ? [{ id: task.id, cycleDue: cycle.cycleDue }] : [];
			});
			await apiPostAuth('/tasks/bulk', { ids: selected, data, ...(cycles.length ? { cycles } : {}) });
			showToast(t('views.bulk.done', { count }), 'success');
			await loadTasks();
		} catch (e: unknown) {
			showToast(errMessage(e, t('views.bulk.failed')), 'error');
		} finally {
			bulkBusy = false;
		}
	}

	async function ensureFilters() {
		if (filtersLoaded) return;
		try {
			savedFilters = await apiGetAuth<SavedFilter[]>('/filters');
			filtersLoaded = true;
		} catch (e: unknown) {
			showToast(errMessage(e, t('views.toast.loadFiltersFailed')), 'error');
		}
	}

	/** The parameters that choose what is listed: a saved filter, or a search or due preset given in a link. */
	const urlKey = (filter: string | null, given: FilterCriteria = {}) => JSON.stringify([filter, given]);
	const NO_PARAMS = { filter: null, search: null, due: null };

	/** The view or those parameters changed (or this is the first load): apply them, then load. */
	async function syncFromUrl(param: string | null, given: FilterCriteria, all: boolean) {
		const key = urlKey(param, given);
		if (key === appliedKey) {
			if (all !== appliedWhole) {
				appliedWhole = all;
				await loadTasks();
			}
			return;
		}
		appliedKey = key;
		appliedWhole = all;
		if (param) {
			await ensureFilters();
			const f = savedFilters.find((x) => String(x.id) === param);
			if (f) {
				criteria = { ...(f.filters ?? {}) };
				selectedFilterId = String(f.id);
			} else {
				showToast(t('views.toast.filterNotFound'), 'error');
				criteria = {};
				selectedFilterId = '';
				appliedKey = urlKey(null);
				setParams(NO_PARAMS);
			}
		} else {
			criteria = given;
			selectedFilterId = '';
			if (given.search) {
				sort = 'relevance';
				order = 'ASC';
			}
		}
		currentPage = 1;
		await loadTasks();
	}

	$effect(() => {
		const param = page.url.searchParams.get('filter');
		const given = param ? {} : criteriaFromParams(page.url.searchParams);
		const all = whole;
		untrack(() => void syncFromUrl(param, given, all));
	});

	onMount(async () => {
		const me = await getCurrentUser();
		if (!me) {
			goto('/user/login');
			return;
		}
		void loadProjectNames().then((n) => (projectNames = n));
		void loadFilterProjects().then((n) => (projectName = n));
		void ensureFilters();
		try {
			const all = await apiGetAuth<Project[]>('/nodes?type=project');
			moveTargets = all.filter((p) => p.access === 'write' || p.access === 'admin');
		} catch {
			// moving is optional: the select just offers "no project"
		}
	});

	function chooseSavedFilter(id: string) {
		selectedFilterId = id;
		setParams({ ...NO_PARAMS, filter: id || null });
	}

	function clearFilter() {
		showSave = false;
		showRefine = false;
		if (appliedKey !== urlKey(null)) {
			setParams(NO_PARAMS); // the URL change reloads
		} else {
			criteria = {};
			selectedFilterId = '';
			currentPage = 1;
			void loadTasks();
		}
	}

	function openRefine() {
		draftCriteria = { ...criteria };
		showRefine = !showRefine;
	}

	/** Apply hand-edited criteria; they are no longer the saved filter named in the URL. */
	function applyRefine() {
		criteria = cleanCriteria(draftCriteria);
		selectedFilterId = '';
		showRefine = false;
		currentPage = 1;
		if (appliedKey !== urlKey(null)) {
			appliedKey = urlKey(null); // so the URL change below does not reload a second time
			setParams(NO_PARAMS);
		}
		void loadTasks();
	}

	async function saveCurrentFilters(e: Event) {
		e.preventDefault();
		if (!saveName.trim() || saving) return;
		saving = true;
		try {
			const created = await apiPostAuth<SavedFilter>('/filters', {
				name: saveName.trim(),
				filters: cleanCriteria(criteria)
			});
			savedFilters = [...savedFilters, created];
			saveName = '';
			showSave = false;
			selectedFilterId = String(created.id);
			appliedKey = urlKey(String(created.id)); // criteria are already applied: no reload needed
			setParams({ ...NO_PARAMS, filter: String(created.id) });
			showToast(t('views.toast.filterSaved'), 'success');
		} catch (e: unknown) {
			showToast(errMessage(e, t('views.toast.saveFilterFailed')), 'error');
		} finally {
			saving = false;
		}
	}

	async function changeSort(field: string) {
		if (sort === field) {
			if (field === 'relevance') return; // it has one direction only
			order = order === 'ASC' ? 'DESC' : 'ASC';
		} else {
			sort = field;
			order = FIRST_ORDER[field] ?? 'ASC';
		}
		currentPage = 1;
		await loadTasks();
	}
	async function prevPage() {
		if (currentPage > 1) {
			currentPage -= 1;
			await loadTasks();
		}
	}
	async function nextPage() {
		if (currentPage < pages) {
			currentPage += 1;
			await loadTasks();
		}
	}

	/** Tasks saved from the Gantt chart (moved, resized, pushed): put the new versions in place. */
	function mergeTasks(updated: Task[]) {
		const byId = new Map(updated.map((u) => [u.id, u]));
		tasks = tasks.map((t) => (byId.has(t.id) ? { ...t, ...byId.get(t.id) } : t));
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
			tasks = tasks.map((t) => (t.id === taskId ? { ...t, ...updated } : t));
			if (!announceRecurrence(status, before, updated)) showToast(t('views.toast.statusUpdated'), 'success');
		} catch (e: unknown) {
			showToast(errMessage(e, t('views.toast.statusFailed')), 'error');
		}
	}
</script>

<PageHeader title={t('views.tasks.title')}>
	{#snippet actions()}
		<Checkbox
			checked={showArchived}
			onchange={(e) => setShowArchived((e.currentTarget as HTMLInputElement).checked)}
			class="text-sm"
		>
			{t('archive.showArchived')}
		</Checkbox>
		<Button href="/tasks/create"><PlusOutline class="w-4 h-4 mr-1" />{t('views.tasks.create')}</Button>
	{/snippet}
</PageHeader>

<ButtonGroup class="mb-4 max-w-full overflow-x-auto *:shrink-0 *:whitespace-nowrap *:ring-primary-700!">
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

<div class="flex items-center gap-2 mb-3 flex-wrap">
	<label for="saved-filter" class="text-sm text-gray-500 dark:text-gray-400">
		{t('views.savedFilter.label')}
	</label>
	<Select
		placeholder=""
		id="saved-filter"
		class="w-auto"
		value={selectedFilterId}
		onchange={(e) => chooseSavedFilter((e.target as HTMLSelectElement).value)}
	>
		<option value="">{t('common.none')}</option>
		{#each savedFilters as f (f.id)}<option value={String(f.id)}>{f.name}</option>{/each}
	</Select>
	<Button size="sm" color="light" onclick={openRefine}>
		{showRefine ? t('views.filter.hideEditor') : t('views.filter.edit')}
	</Button>
	<a href="/filters" class="text-xs text-primary-700 dark:text-primary-400 hover:underline">
		{t('views.filter.manage')}
	</a>
</div>

{#if showRefine}
	<div class="mb-3 p-3 border border-gray-200 dark:border-gray-700 rounded-lg">
		<CriteriaEditor bind:criteria={draftCriteria} projects={projectOptions} idPrefix="tasks-crit" />
		<div class="mt-3 flex gap-2">
			<Button size="sm" onclick={applyRefine}>{t('views.filter.apply')}</Button>
			<Button size="sm" color="light" onclick={() => (showRefine = false)}>{t('common.cancel')}</Button>
		</div>
	</div>
{/if}

{#if chips.length}
	<div class="flex items-center gap-2 mb-3 flex-wrap" role="group" aria-label={t('views.filter.active')}>
		{#each chips as chip (chip)}<Badge color="indigo">{chip}</Badge>{/each}
		<Button size="xs" color="light" onclick={clearFilter}>{t('common.clear')}</Button>
		{#if !showSave}
			<Button size="xs" color="light" onclick={() => (showSave = true)}>
				{t('views.filter.saveCurrent')}
			</Button>
		{:else}
			<form onsubmit={saveCurrentFilters} class="flex items-center gap-2">
				<Input
					type="text"
					size="sm"
					bind:value={saveName}
					placeholder={t('views.filter.name')}
					required
					class="w-44"
					aria-label={t('views.filter.name')}
				/>
				<Button type="submit" size="xs" disabled={saving || !saveName.trim()}>{t('common.save')}</Button>
				<Button type="button" size="xs" color="light" onclick={() => (showSave = false)}>
					{t('common.cancel')}
				</Button>
			</form>
		{/if}
	</div>
{/if}

{#if viewMode === 'list' || viewMode === 'table'}
	<div class="flex items-center gap-2 mb-4 flex-wrap">
		<span class="text-sm text-gray-500 dark:text-gray-400">{t('views.sort.label')}</span>
		<ButtonGroup class="max-w-full overflow-x-auto *:shrink-0 *:whitespace-nowrap *:ring-primary-700!">
			{#each sortFields as [field, label] (field)}
				<Button
					size="sm"
					color={sort === field ? 'primary' : 'light'}
					aria-pressed={sort === field}
					onclick={() => changeSort(field)}
				>
					{t(label)}{#if sort === field && field !== 'relevance'}<span aria-hidden="true">
							&nbsp;{order === 'ASC' ? '↑' : '↓'}
						</span><span class="sr-only">
							, {t(order === 'ASC' ? 'views.sort.ascending' : 'views.sort.descending')}
						</span>{/if}
				</Button>
			{/each}
		</ButtonGroup>
	</div>
{/if}

{#snippet pager(extraClass: string)}
	<div class="flex items-center gap-3 justify-center {extraClass}">
		<Button size="sm" color="light" disabled={currentPage === 1} onclick={prevPage}>
			<ChevronLeftOutline class="w-4 h-4 mr-1" />{t('views.pager.prev')}
		</Button>
		<span class="text-sm text-gray-500 dark:text-gray-400">
			{t('views.pager.position', { page: currentPage, pages })}
		</span>
		<Button size="sm" color="light" disabled={currentPage >= pages} onclick={nextPage}>
			{t('common.next')}<ChevronRightOutline class="w-4 h-4 ml-1" />
		</Button>
	</div>
{/snippet}

{#if loading}
	<p class="text-gray-500 dark:text-gray-400">{t('views.tasks.loading')}</p>
{:else if error}
	<Alert color="red">{error}</Alert>
{:else if viewMode === 'list'}
	{#if tasks.length}
		<div class="flex items-center gap-2 mb-3 flex-wrap">
			<label class="flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400 cursor-pointer">
				<input
					type="checkbox"
					class="w-4 h-4"
					checked={selected.length > 0 && selected.length === tasks.length}
					onchange={() => (selected = selected.length === tasks.length ? [] : tasks.map((t) => t.id))}
				/>
				{t('views.bulk.selectAll')}
			</label>
			{#if selected.length}
				<span class="text-sm text-gray-700 dark:text-gray-300">
					{t('views.bulk.selected', { count: selected.length })}
				</span>
				<Select
					placeholder=""
					size="sm"
					class="w-auto"
					disabled={bulkBusy}
					value=""
					aria-label={t('views.bulk.setStatus')}
					onchange={(e) => {
						const el = e.target as HTMLSelectElement;
						if (el.value) void bulkUpdate({ status: el.value as NodeStatus });
						el.value = '';
					}}
				>
					<option value="">{t('views.bulk.setStatus')}</option>
					<option value="open">{t('common.status.open')}</option>
					<option value="in_progress">{t('common.status.in_progress')}</option>
					<option value="done">{t('common.status.done')}</option>
				</Select>
				<Select
					placeholder=""
					size="sm"
					class="w-auto"
					disabled={bulkBusy}
					value=""
					aria-label={t('views.bulk.setPriority')}
					onchange={(e) => {
						const el = e.target as HTMLSelectElement;
						if (el.value) void bulkUpdate({ priority: Number(el.value) });
						el.value = '';
					}}
				>
					<option value="">{t('views.bulk.setPriority')}</option>
					{#each [1, 2, 3, 4, 5] as p (p)}<option value={p}>
							{t(`common.priority.${p}` as MessageKey)}
						</option>{/each}
				</Select>
				<Select
					placeholder=""
					size="sm"
					class="w-auto"
					disabled={bulkBusy}
					value=""
					aria-label={t('views.bulk.moveTo')}
					onchange={(e) => {
						const el = e.target as HTMLSelectElement;
						if (el.value) void bulkUpdate({ parentId: el.value === 'none' ? null : Number(el.value) });
						el.value = '';
					}}
				>
					<option value="">{t('views.bulk.moveTo')}</option>
					<option value="none">{t('tasks.details.noProject')}</option>
					{#each treeOptions(moveTargets) as o (o.id)}<option value={String(o.id)}>
							{o.label}
						</option>{/each}
				</Select>
				<Button size="xs" color="light" onclick={() => (selected = [])}>{t('common.clear')}</Button>
			{/if}
		</div>
		<TaskListView
			{tasks}
			{projectNames}
			onStatusChange={updateTaskStatus}
			{selected}
			onToggle={toggleSelected}
		/>
		{@render pager('')}
	{:else}
		<div class="text-center py-12 text-gray-500 dark:text-gray-400">
			<CheckCircleOutline class="w-12 h-12 mx-auto mb-3" />
			<p>
				{t('views.tasks.empty')}
				<a href="/tasks/create" class="text-primary-700 dark:text-primary-400 underline hover:no-underline">
					{t('views.tasks.emptyCreate')}
				</a>
			</p>
		</div>
	{/if}
{:else if viewMode === 'kanban'}
	<StatusKanbanView {tasks} columns={KANBAN_COLS} onStatusChange={updateTaskStatus} {projectNames} />
{:else if viewMode === 'table'}
	<TableView {tasks} large {projectNames} />
	{#if tasks.length}{@render pager('mt-4')}{/if}
{:else if viewMode === 'gantt'}
	<GanttView {tasks} large {projectNames} onTasksChange={mergeTasks} />
{:else if viewMode === 'calendar'}
	<CalendarView {criteria} {showArchived} {projectNames} />
{/if}
