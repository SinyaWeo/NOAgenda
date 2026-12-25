<script lang="ts">
	import { untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { apiGetAll, apiGetAuth, apiPutAuth } from '#lib/api.js';
	import { userTimeZone } from '#lib/auth.svelte.js';
	import {
		addDaysKey,
		bucketByDay,
		sortDay,
		dayBounds,
		dayKey,
		dayKeyOf,
		dayOf,
		keyParts,
		keyToDate,
		monthGrid,
		rescheduled,
		weekRow,
		type DayKey,
		type WeekStart
	} from '#lib/calendar.js';
	import { errMessage } from '#lib/errors.js';
	import { cleanCriteria, criteriaToQuery } from '#lib/filters.js';
	import { t, fmt, locale } from '#lib/i18n/index.js';
	import ParentTask from '#lib/components/task/ParentTask.svelte';
	import { taskProjectId } from '#lib/project-groups.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { FilterCriteria, Task } from '#lib/types.js';
	import type { TaskOccurrence } from '#lib/types-task.js';
	import { Button, ButtonGroup } from 'flowbite-svelte';
	import { isOverdue } from './util';

	interface Props {
		/** Show only this project's tasks (and its repeating tasks' future cycles). */
		projectId?: number;
		/** Filters of the global task page; their due dates count within the visible range. */
		criteria?: FilterCriteria;
		/** Archived tasks too. */
		showArchived?: boolean;
		/** The viewer may not change these tasks: they cannot be dragged to another day. */
		readOnly?: boolean;
		/** Start in the week view (compact, e.g. on the dashboard) instead of the month. */
		initialMode?: 'month' | 'week';
		/** id -> name of the user's projects: each task then shows a link to its project. */
		projectNames?: Record<number, string>;
		/** Changes whenever something was added elsewhere on the page: load again. */
		version?: number;
	}
	let {
		projectId,
		criteria,
		showArchived = false,
		readOnly = false,
		initialMode = 'month',
		projectNames = {},
		version = 0
	}: Props = $props();

	type Entry =
		| { kind: 'task'; id: number; date: string; task: Task }
		| { kind: 'occurrence'; id: number; date: string; occurrence: TaskOccurrence };

	const MAX_CHIPS = 3;
	const zone = $derived(userTimeZone());
	const weekStart = $derived<WeekStart>(locale.current === 'cs' ? 1 : 0);
	const todayKey = $derived(dayKeyOf(new Date(), zone));

	let mode = $state<'month' | 'week'>(untrack(() => initialMode));
	let anchor = $state<DayKey | null>(null); // a day inside the visible month/week; null = today
	const focus = $derived(anchor ?? todayKey);

	const rows = $derived.by<DayKey[][]>(() => {
		if (mode === 'week') return [weekRow(focus, weekStart)];
		const { year, month } = keyParts(focus);
		return monthGrid(year, month, weekStart);
	});
	const days = $derived(rows.flat());
	const focusMonth = $derived(keyParts(focus).month);
	const title = $derived(
		mode === 'month'
			? fmt.monthYear(keyToDate(dayKey(keyParts(focus).year, keyParts(focus).month, 1)))
			: `${fmt.day(keyToDate(days[0]))} – ${fmt.day(keyToDate(days[6]))}`
	);
	const headers = $derived(weekRow(todayKey, weekStart).map((k) => fmt.weekdayShort(keyToDate(k))));

	// Future cycles cannot honour filters, so they are left out while any apply.
	const clean = $derived(cleanCriteria(criteria ?? {}));
	const baseQuery = $derived(criteriaToQuery(clean, zone));
	const filtered = $derived(Object.keys(clean).length > 0);
	/** Asked for tasks without a due date: they are on no day. */
	const undated = $derived(clean.due === 'none');

	let tasks = $state<Task[]>([]);
	let occurrences = $state<TaskOccurrence[]>([]);
	let loadError = $state(false);
	let loadSeq = 0;

	async function load() {
		const seq = ++loadSeq;
		const first = days[0];
		const last = days[days.length - 1];
		const from = dayBounds(first, zone).start.toISOString();
		const to = dayBounds(last, zone).end.toISOString();
		const q = new URLSearchParams(baseQuery);
		// The visible days and those of the due filter: what is in both (all are ISO texts in UTC).
		const after = q.get('dueAfter');
		const before = q.get('dueBefore');
		q.set('dueAfter', after && after > from ? after : from);
		q.set('dueBefore', before && before < to ? before : to);
		q.set('sort', 'dueDate');
		if (showArchived) q.set('includeArchived', 'true');
		const o = new URLSearchParams({ from, to });
		if (projectId !== undefined) {
			for (const params of [q, o]) {
				params.set('projectId', String(projectId));
				params.set('includeSubtasks', 'true');
			}
		}
		try {
			const [list, future] = await Promise.all([
				undated ? Promise.resolve([] as Task[]) : apiGetAll<Task>(`/tasks?${q}`),
				filtered
					? Promise.resolve([] as TaskOccurrence[])
					: apiGetAuth<TaskOccurrence[]>(`/tasks/occurrences?${o}`)
			]);
			if (seq !== loadSeq) return;
			tasks = list;
			occurrences = future;
			loadError = false;
		} catch (e: unknown) {
			if (seq !== loadSeq) return;
			loadError = true;
			showToast(errMessage(e, t('views.calendar.loadFailed')), 'error');
		}
	}

	// Reload whenever the visible range, the filters or the project change.
	$effect(() => {
		void days;
		void baseQuery;
		void showArchived;
		void projectId;
		void filtered;
		void zone;
		void version;
		void untrack(load);
	});

	const byDay = $derived.by(() => {
		const entries: Entry[] = [
			...tasks
				.filter((x) => x.dueDate)
				.map((task): Entry => ({ kind: 'task', id: task.id, date: task.dueDate as string, task })),
			...occurrences.map((occurrence): Entry => ({
				kind: 'occurrence',
				id: occurrence.taskId,
				date: occurrence.dueDate,
				occurrence
			}))
		];
		const days = bucketByDay(entries, (e) => e.date, timed, zone);
		for (const [key, list] of days)
			days.set(
				key,
				sortDay(list, timed, (e) => e.date)
			);
		return days;
	});

	/** Does the entry's due date have a time of day (shown before its title, and sorted after whole-day ones)? */
	function timed(entry: Entry): boolean {
		return entry.kind === 'task' ? !!entry.task.dueHasTime : !!entry.occurrence.dueHasTime;
	}

	function step(direction: -1 | 1) {
		if (mode === 'week') {
			anchor = addDaysKey(focus, 7 * direction);
		} else {
			const { year, month } = keyParts(focus);
			anchor = dayKey(year, month + direction, 1);
		}
	}

	function showWeekOf(key: DayKey) {
		anchor = key;
		mode = 'week';
	}

	// Drag a task to another day.
	let draggingId = $state<number | null>(null);
	let overDay = $state<DayKey | null>(null);

	function onDragStart(e: DragEvent, task: Task) {
		if (!e.dataTransfer) return;
		e.dataTransfer.effectAllowed = 'move';
		e.dataTransfer.setData('text/plain', String(task.id));
		draggingId = task.id;
	}

	function onDragEnd() {
		draggingId = null;
		overDay = null;
	}

	function onDragOver(e: DragEvent, key: DayKey) {
		if (draggingId == null) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		overDay = key;
	}

	async function onDrop(e: DragEvent, key: DayKey) {
		e.preventDefault();
		const task = tasks.find((x) => x.id === draggingId);
		onDragEnd();
		if (!task?.dueDate || dayOf(task.dueDate, task.dueHasTime, zone) === key) return;
		try {
			const updated = await apiPutAuth<Task>(`/tasks/${task.id}`, rescheduled(task, key, zone));
			tasks = tasks.map((x) => (x.id === task.id ? { ...x, ...updated } : x));
			showToast(t('views.calendar.moved'), 'success');
			if (updated.repeatAfter) await load(); // its future cycles moved with it
		} catch (err: unknown) {
			showToast(errMessage(err, t('views.calendar.moveFailed')), 'error');
		}
	}

	const name = (task: Task) => task.title ?? task.name ?? '';

	/** The days as rows of the table. */
	const weeks = $derived(
		Array.from({ length: Math.ceil(days.length / 7) }, (_, i) => days.slice(i * 7, i * 7 + 7))
	);

	// Phones: seven columns of about 50px cannot show titles, so the days with tasks are listed instead.
	const narrow = new MediaQuery('max-width: 639px');
	const agendaDays = $derived(
		days.filter(
			(k) => (mode === 'week' || keyParts(k).month === focusMonth) && (byDay.get(k)?.length || k === todayKey)
		)
	);
</script>

{#snippet chip(entry: Entry)}
	{const entryProject = $derived(
		entry.kind === 'task' ? taskProjectId(entry.task, projectNames) : entry.occurrence.projectId
	)}
	{#if entry.kind === 'task'}
		<a
			href="/tasks/{entry.task.id}"
			class={[
				'calendar-task-chip',
				{
					'calendar-task-overdue': isOverdue(entry.task),
					'calendar-task-done': entry.task.status === 'done'
				}
			]}
			data-status={isOverdue(entry.task) ? 'overdue' : entry.task.status}
			data-priority={entry.task.priority}
			draggable={narrow.current || readOnly ? undefined : 'true'}
			title={name(entry.task)}
			ondragstart={(e) => onDragStart(e, entry.task)}
			ondragend={onDragEnd}
		>
			{#if timed(entry)}<span class="calendar-task-time">{fmt.time(entry.date)}</span>{/if}
			{name(entry.task)}
			{#if isOverdue(entry.task)}<span class="sr-only">({t('tasks.details.overdue')})</span>{/if}
		</a>
	{:else}
		<a
			href="/tasks/{entry.occurrence.taskId}"
			class="calendar-task-chip calendar-task-future"
			data-priority={entry.occurrence.priority}
			title="{entry.occurrence.title ?? ''} — {t('views.calendar.repeats')}"
		>
			<span aria-hidden="true">↻</span>
			{#if timed(entry)}<span class="calendar-task-time">{fmt.time(entry.date)}</span>{/if}
			{entry.occurrence.title ?? ''}
		</a>
	{/if}
	<ParentTask
		title={entry.kind === 'task' ? entry.task.parentTitle : entry.occurrence.parentTitle}
		class="calendar-task-parent"
	/>
	{#if entryProject != null && projectNames[entryProject]}
		<a href="/projects/{entryProject}" class="calendar-task-project">{projectNames[entryProject]}</a>
	{/if}
{/snippet}

<div class="flex items-center justify-between gap-3 mb-3 flex-wrap">
	<div class="flex items-center gap-2">
		<ButtonGroup>
			<Button size="xs" color="light" aria-label={t('views.calendar.prev')} onclick={() => step(-1)}>
				‹
			</Button>
			<Button size="xs" color="light" onclick={() => (anchor = null)}>{t('views.calendar.today')}</Button>
			<Button size="xs" color="light" aria-label={t('views.calendar.next')} onclick={() => step(1)}>›</Button>
		</ButtonGroup>
		<h2 class="text-lg font-semibold m-0 capitalize text-gray-800 dark:text-gray-100">{title}</h2>
	</div>
	<ButtonGroup>
		<Button
			size="xs"
			color={mode === 'month' ? 'primary' : 'light'}
			aria-pressed={mode === 'month'}
			onclick={() => (mode = 'month')}
		>
			{t('views.calendar.month')}
		</Button>
		<Button
			size="xs"
			color={mode === 'week' ? 'primary' : 'light'}
			aria-pressed={mode === 'week'}
			onclick={() => (mode = 'week')}
		>
			{t('views.calendar.week')}
		</Button>
	</ButtonGroup>
</div>

{#if narrow.current}
	<div class="calendar-agenda" role="group" aria-label={title} data-testid="calendar-agenda">
		{#each agendaDays as key (key)}
			{const entries = $derived(byDay.get(key) ?? [])}
			<section class={['calendar-agenda-day', { 'calendar-day-today': key === todayKey }]}>
				<h3 class="calendar-agenda-date">{fmt.dayLong(keyToDate(key))}</h3>
				{#each entries as entry (entry.kind + entry.id + entry.date)}
					{@render chip(entry)}
				{:else}
					<p class="text-xs text-gray-500 dark:text-gray-400 m-0">{t('views.calendar.agendaEmptyDay')}</p>
				{/each}
			</section>
		{:else}
			<p class="text-sm text-gray-500 dark:text-gray-400">{t('views.calendar.agendaEmpty')}</p>
		{/each}
	</div>
{:else}
	<div class="calendar-grid" role="table" aria-label={title}>
		<div class="contents" role="row">
			{#each headers as h (h)}
				<div class="calendar-day-header" role="columnheader">{h}</div>
			{/each}
		</div>
		{#each weeks as week (week[0])}
			<div class="contents" role="row">
				{#each week as key (key)}
					{const entries = $derived(byDay.get(key) ?? [])}
					{const shown = $derived(mode === 'week' ? entries : entries.slice(0, MAX_CHIPS))}
					<!-- Only a drop target; without a mouse a task's date is changed on its page. -->
					<!-- svelte-ignore a11y_interactive_supports_focus -->
					<div
						class={[
							'calendar-day',
							{
								'calendar-day-other': mode === 'month' && keyParts(key).month !== focusMonth,
								'calendar-day-today': key === todayKey,
								'calendar-day-over': overDay === key,
								'calendar-day-tall': mode === 'week'
							}
						]}
						role="cell"
						data-day={key}
						ondragover={(e) => onDragOver(e, key)}
						ondragleave={(e) => {
							if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) overDay = null;
						}}
						ondrop={(e) => onDrop(e, key)}
					>
						<div class="calendar-day-num" aria-current={key === todayKey ? 'date' : undefined}>
							<span class="sr-only">{fmt.dayLong(keyToDate(key))}</span><span aria-hidden="true">
								{keyParts(key).day}
							</span>
						</div>
						{#each shown as entry (entry.kind + entry.id + entry.date)}
							{@render chip(entry)}
						{/each}
						{#if shown.length < entries.length}
							<button type="button" class="calendar-more" onclick={() => showWeekOf(key)}>
								{t('views.calendar.more', { count: entries.length - shown.length })}
							</button>
						{/if}
					</div>
				{/each}
			</div>
		{/each}
	</div>
{/if}

<p class="text-xs text-gray-500 dark:text-gray-400 mt-3">
	{undated
		? t('views.calendar.undatedNote')
		: filtered
			? t('views.calendar.filtersNote')
			: narrow.current || readOnly
				? t('views.calendar.legendAgenda')
				: t('views.calendar.legend')}
</p>
{#if loadError}<p class="text-xs text-red-700 dark:text-red-400 mt-1">
		{t('views.calendar.loadFailed')}
	</p>{/if}
