<script lang="ts">
	import ChecklistCount from '#lib/components/task/ChecklistCount.svelte';
	import ParentTask from '#lib/components/task/ParentTask.svelte';
	import ShowMore from '#lib/components/ShowMore.svelte';
	import { LIST_START, takeFromGroups } from '#lib/partial-list.js';
	import type { Task } from '#lib/types.js';
	import type { StatusChangeHandler } from '#lib/types-views.js';
	import { Card, Progressbar } from 'flowbite-svelte';
	import { ExclamationCircleOutline, FlagOutline } from 'flowbite-svelte-icons';
	import { deadlineWarning, isOverdue } from './util';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { formatTaskDate } from '#lib/dates.js';
	import { showSaved } from '#lib/keep-control.js';
	import { groupByProject } from '#lib/project-groups.js';

	interface Props {
		tasks: Task[];
		projectNames: Record<number, string>;
		onStatusChange: StatusChangeHandler;
		/** Bulk selection: pass both to show a checkbox on every task. */
		selected?: number[];
		onToggle?: (taskId: number) => void;
	}
	let { tasks, projectNames, onStatusChange, selected = [], onToggle }: Props = $props();

	/** How many are drawn (see `partial-list.ts`). */
	let limit = $state(LIST_START);
	const groups = $derived(groupByProject(tasks, projectNames));
	const sizes = $derived(new Map(groups.map((g) => [g.projectId, g.tasks.length])));
</script>

{#each takeFromGroups(groups, limit) as group (group.projectId)}
	<section class="mb-6">
		<h2 class="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-baseline gap-2">
			{#if group.projectId != null}
				<a href="/projects/{group.projectId}" class="hover:underline">{group.name}</a>
			{:else}
				{t('views.tasks.noProject')}
			{/if}
			<span class="text-xs font-normal text-gray-500 dark:text-gray-400">{sizes.get(group.projectId)}</span>
		</h2>
		<div class="flex flex-col gap-2">
			{#each group.tasks as task (task.id)}
				{const due = $derived(task.dueDate ? new Date(task.dueDate) : null)}
				{const overdue = $derived(isOverdue(task))}
				{const pastDeadline = $derived(deadlineWarning(task))}
				<Card
					class="max-w-none flex flex-col gap-2 p-3.5 {overdue
						? 'border-red-300 dark:bg-gray-800 dark:border-red-700'
						: ''}"
				>
					<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
						{#if onToggle}
							<input
								type="checkbox"
								class="w-4 h-4 pointer-coarse:w-6 pointer-coarse:h-6 shrink-0 cursor-pointer"
								checked={selected.includes(task.id)}
								onchange={() => onToggle(task.id)}
								aria-label={t('views.bulk.select', { title: task.title ?? '' })}
							/>
						{/if}
						<div class="flex-1 min-w-48">
							<a
								href="/tasks/{task.id}"
								class="font-medium text-gray-900 dark:text-white hover:underline {task.status === 'done'
									? 'line-through text-gray-500 dark:text-gray-400'
									: ''}"
							>
								{task.title}
							</a>
							<ChecklistCount {task} class="ml-1.5" />
							<ParentTask title={task.parentTitle} class="ml-1.5 text-xs" />
							{#if task.isArchived}<span class="text-xs font-medium tone-gray ml-1.5">
									{t('archive.marker')}
								</span>{/if}
						</div>
						<div class="flex flex-wrap items-center justify-end gap-x-3 sm:gap-x-4 gap-y-1 min-w-0">
							<span
								class="text-xs flex items-center gap-0.5 sm:w-28 {overdue
									? 'text-red-700 dark:text-red-400'
									: due !== null
										? 'text-gray-600 dark:text-gray-300'
										: 'text-gray-500 dark:text-gray-400'}"
								title={t('common.field.dueDate')}
							>
								{#if overdue}<ExclamationCircleOutline class="w-3.5 h-3.5 shrink-0" aria-hidden="true" /><span
										class="sr-only"
									>
										{t('tasks.details.overdue')}
									</span>{/if}
								{due !== null ? formatTaskDate(task.dueDate, task.dueHasTime) : t('views.notSet')}
								{#if pastDeadline}
									<span class="inline-flex tone-yellow" title={pastDeadline}>
										<FlagOutline class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
										<span class="sr-only">{pastDeadline}</span>
									</span>
								{/if}
							</span>
							<span class="text-xs sm:w-16" data-priority={task.priority} title={t('common.field.priority')}>
								{task.priority && task.priority > 0
									? t(`common.priority.${task.priority}` as MessageKey)
									: '—'}
							</span>
							<select
								class="text-xs rounded-full ps-2 pe-8 py-0.5 pointer-coarse:py-2 font-semibold border-0 cursor-pointer bg-transparent"
								data-status={task.status}
								value={task.status ?? 'open'}
								onchange={(e) =>
									showSaved(
										e.currentTarget,
										onStatusChange(task.id, e.currentTarget.value as 'open' | 'in_progress' | 'done'),
										() => task.status ?? 'open'
									)}
								aria-label={t('views.changeStatus')}
								title={t('common.field.status')}
							>
								<option value="open">{t('common.status.open')}</option>
								<option value="in_progress">{t('common.status.in_progress')}</option>
								<option value="done">{t('common.status.done')}</option>
							</select>
						</div>
					</div>
					{#if task.percentDone && task.percentDone > 0}
						<Progressbar progress={task.percentDone} size="h-4" color="indigo" labelInside />
					{/if}
				</Card>
			{/each}
		</div>
	</section>
{/each}
<ShowMore total={tasks.length} bind:limit />
