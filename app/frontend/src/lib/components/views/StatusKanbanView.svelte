<script lang="ts">
	import ChecklistCount from '#lib/components/task/ChecklistCount.svelte';
	import ParentTask from '#lib/components/task/ParentTask.svelte';
	import ShowMore from '#lib/components/ShowMore.svelte';
	import { COLUMN_START } from '#lib/partial-list.js';
	import type { Task } from '#lib/types.js';
	import type { KanbanColumn, StatusChangeHandler } from '#lib/types-views.js';
	import { taskProjectId } from '#lib/project-groups.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { formatTaskDate } from '#lib/dates.js';
	import { isOverdue } from './util';
	import Menu from '#lib/components/Menu.svelte';
	import MenuItem from '#lib/components/MenuItem.svelte';
	import { CheckOutline, DotsHorizontalOutline } from 'flowbite-svelte-icons';

	interface Props {
		tasks: Task[];
		columns: KanbanColumn[];
		/** Called when a card is dropped on another column or moved with its menu; omit for a read-only board. */
		onStatusChange?: StatusChangeHandler;
		projectNames?: Record<number, string>;
	}
	let { tasks, columns, onStatusChange, projectNames = {} }: Props = $props();

	/** How many cards of each column are drawn, where it is more than at the start (see `partial-list.ts`). */
	const limits = $state<Record<string, number>>({});
	const limitOf = (id: string) => limits[id] ?? COLUMN_START;

	let draggingId = $state<number | null>(null);
	let overCol = $state<string | null>(null);

	function onDragStart(e: DragEvent, task: Task) {
		if (!onStatusChange || !e.dataTransfer) return;
		e.dataTransfer.effectAllowed = 'move';
		e.dataTransfer.setData('text/plain', String(task.id));
		draggingId = task.id;
	}

	function onDragEnd() {
		draggingId = null;
		overCol = null;
	}

	/** A column's id for keys and drag state; the "No status" column (key null) is 'none'. */
	const colId = (key: KanbanColumn['key']) => key ?? 'none';

	function onDragOver(e: DragEvent, key: KanbanColumn['key']) {
		if (draggingId == null) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		overCol = colId(key);
	}

	function onDrop(e: DragEvent, key: KanbanColumn['key']) {
		e.preventDefault();
		const task = tasks.find((x) => x.id === draggingId);
		onDragEnd();
		if (task && (task.status ?? null) !== key) void onStatusChange?.(task.id, key);
	}

	/** The card's menu: the same move without dragging (touch screens, keyboard). */
	function moveTo(task: Task, key: KanbanColumn['key']) {
		if ((task.status ?? null) !== key) void onStatusChange?.(task.id, key);
	}
</script>

<div class="board-cols">
	{#each columns as col (colId(col.key))}
		{const colTasks = $derived(tasks.filter((t) => (t.status ?? null) === col.key))}
		<div
			class={['board-col', { 'board-col-over': overCol === colId(col.key) }]}
			role="group"
			aria-label={col.label}
			ondragover={(e) => onDragOver(e, col.key)}
			ondragleave={(e) => {
				if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) overCol = null;
			}}
			ondrop={(e) => onDrop(e, col.key)}
		>
			<div class="board-col-header">
				<h3 class="text-sm font-semibold text-gray-700 dark:text-gray-300 m-0">
					{col.label}
				</h3>
				<span class="text-xs text-gray-500 dark:text-gray-400">{colTasks.length}</span>
			</div>
			<div class="board-col-body">
				{#if colTasks.length}
					<div class="contents" role="list">
						{#each colTasks.slice(0, limitOf(colId(col.key))) as task (task.id)}
							{const pid = $derived(taskProjectId(task, projectNames))}
							<div
								class={['board-card mb-2', { 'board-card-dragging': draggingId === task.id }]}
								role="listitem"
								draggable={onStatusChange ? 'true' : undefined}
								ondragstart={(e) => onDragStart(e, task)}
								ondragend={onDragEnd}
							>
								<a
									href="/tasks/{task.id}"
									class="font-medium text-sm text-gray-800 dark:text-gray-200 hover:underline"
								>
									{task.title}
								</a>
								<ChecklistCount {task} class="ml-1" />
								<ParentTask title={task.parentTitle} class="block text-xs" />
								{#if pid != null && projectNames[pid]}<a
										href="/projects/{pid}"
										class="block text-xs text-gray-500 dark:text-gray-400 mt-0.5 hover:underline"
									>
										{projectNames[pid]}
									</a>{/if}
								{#if task.dueDate}
									{const overdue = $derived(isOverdue(task))}
									<div
										class="text-xs {overdue
											? 'text-red-700 dark:text-red-400'
											: 'text-gray-500 dark:text-gray-400'} mt-1"
									>
										{formatTaskDate(task.dueDate, task.dueHasTime)}
										{#if overdue}<span class="sr-only">({t('tasks.details.overdue')})</span>{/if}
									</div>
								{/if}
								{#if task.priority && task.priority > 0}<div
										class="text-xs mt-0.5"
										data-priority={task.priority}
									>
										{t(`common.priority.${task.priority}` as MessageKey)}
									</div>{/if}
								{#if onStatusChange}
									<div class="flex justify-end -mb-1">
										<Menu
											id="status-move-{task.id}"
											label={t('views.changeStatus')}
											buttonClass="p-1 pointer-coarse:p-2 pointer-coarse:-m-1.5 rounded text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
											class="w-48"
										>
											{#snippet button()}<DotsHorizontalOutline class="w-4 h-4" />{/snippet}
											{#each columns as target (colId(target.key))}
												{const current = $derived((task.status ?? null) === target.key)}
												<MenuItem
													class="flex items-center gap-2 text-sm {current ? 'font-semibold' : ''}"
													{current}
													onclick={() => moveTo(task, target.key)}
												>
													<CheckOutline
														class="w-3.5 h-3.5 shrink-0 {current ? '' : 'invisible'}"
													/>{target.label}
												</MenuItem>
											{/each}
										</Menu>
									</div>
								{/if}
							</div>
						{/each}
					</div>
				{/if}
				<ShowMore
					total={colTasks.length}
					bind:limit={() => limitOf(colId(col.key)), (n) => (limits[colId(col.key)] = n)}
					class="my-2"
				/>
				{#if !colTasks.length}
					<p class="text-xs text-gray-500 dark:text-gray-400 text-center m-0">{t('views.column.empty')}</p>
				{/if}
			</div>
		</div>
	{/each}
</div>
