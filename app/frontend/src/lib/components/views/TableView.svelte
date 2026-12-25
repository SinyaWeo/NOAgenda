<script lang="ts">
	import ChecklistCount from '#lib/components/task/ChecklistCount.svelte';
	import ParentTask from '#lib/components/task/ParentTask.svelte';
	import { taskProjectId } from '#lib/project-groups.js';
	import { t, fmt, type MessageKey } from '#lib/i18n/index.js';
	import { formatTaskDate } from '#lib/dates.js';
	import ShowMore from '#lib/components/ShowMore.svelte';
	import { LIST_START } from '#lib/partial-list.js';
	import type { Task } from '#lib/types.js';
	import { Table, TableBody, TableBodyCell, TableBodyRow, TableHead, TableHeadCell } from 'flowbite-svelte';
	import { CheckCircleOutline, FlagOutline } from 'flowbite-svelte-icons';
	import { deadlineWarning, isOverdue } from './util';

	interface Props {
		tasks: Task[];
		/** Larger empty-state icon + the global page's wording. */
		large?: boolean;
		/** When given, a Project column is shown. */
		projectNames?: Record<number, string>;
	}
	let { tasks, large = false, projectNames }: Props = $props();

	/** How many are drawn (see `partial-list.ts`). */
	let limit = $state(LIST_START);
</script>

{#if tasks.length}
	<Table>
		<TableHead>
			<TableHeadCell>#</TableHeadCell>
			<TableHeadCell>{t('common.field.title')}</TableHeadCell>
			{#if projectNames}<TableHeadCell>{t('common.field.project')}</TableHeadCell>{/if}
			<TableHeadCell>{t('common.field.status')}</TableHeadCell>
			<TableHeadCell>{t('common.field.priority')}</TableHeadCell>
			<TableHeadCell>{t('common.field.dueDate')}</TableHeadCell>
			<TableHeadCell>{t('common.field.created')}</TableHeadCell>
		</TableHead>
		<TableBody>
			{#each tasks.slice(0, limit) as task (task.id)}
				<TableBodyRow>
					<TableBodyCell class="text-gray-500 dark:text-gray-400">{task.id}</TableBodyCell>
					<TableBodyCell>
						<a href="/tasks/{task.id}" class="font-medium text-gray-800 dark:text-gray-200 hover:underline">
							{task.title}
						</a>
						<ChecklistCount {task} class="ml-1.5" />
						<ParentTask title={task.parentTitle} class="ml-1.5 text-xs" />
						{#if task.isArchived}<span class="text-xs font-medium tone-gray ml-1.5">
								{t('archive.marker')}
							</span>{/if}
					</TableBodyCell>
					{#if projectNames}<TableBodyCell class="text-gray-500 dark:text-gray-400">
							{projectNames[taskProjectId(task, projectNames) ?? 0] ?? '—'}
						</TableBodyCell>{/if}
					<TableBodyCell>
						<span class="inline-flex items-center text-xs font-semibold" data-status={task.status}>
							{task.status ? t(`common.status.${task.status}` as MessageKey) : '—'}
						</span>
					</TableBodyCell>
					<TableBodyCell>
						<span class="text-xs" data-priority={task.priority}>
							{task.priority ? t(`common.priorityShort.${task.priority}` as MessageKey) : '—'}
						</span>
					</TableBodyCell>
					<TableBodyCell
						class={isOverdue(task) ? 'text-red-700 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}
					>
						{task.dueDate ? formatTaskDate(task.dueDate, task.dueHasTime) : '—'}
						{#if isOverdue(task)}· {t('tasks.details.overdue')}{/if}
						{#if deadlineWarning(task)}
							{const warning = $derived(deadlineWarning(task))}
							<span class="inline-flex align-middle tone-yellow" title={warning}>
								<FlagOutline class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								<span class="sr-only">{warning}</span>
							</span>
						{/if}
					</TableBodyCell>
					<TableBodyCell class="text-gray-500 dark:text-gray-400">
						{task.createdAt ? fmt.date(task.createdAt) : '—'}
					</TableBodyCell>
				</TableBodyRow>
			{/each}
		</TableBody>
	</Table>
	<ShowMore total={tasks.length} bind:limit />
{:else}
	<div class="text-center {large ? 'py-12' : 'py-10'} text-gray-500 dark:text-gray-400">
		{#if large}<CheckCircleOutline class="w-12 h-12 mx-auto mb-3" />{/if}
		<p>{large ? t('views.tasks.empty') : t('views.table.empty')}</p>
	</div>
{/if}
