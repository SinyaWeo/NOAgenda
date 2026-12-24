<script lang="ts">
	import ChecklistCount from '#lib/components/task/ChecklistCount.svelte';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { formatTaskDate } from '#lib/dates.js';
	import ShowMore from '#lib/components/ShowMore.svelte';
	import { LIST_START } from '#lib/partial-list.js';
	import type { Task } from '#lib/types.js';
	import { Card } from 'flowbite-svelte';
	import { CheckCircleOutline } from 'flowbite-svelte-icons';
	import { isOverdue } from './util';

	interface Props {
		tasks: Task[];
	}
	let { tasks }: Props = $props();

	/** How many are drawn (see `partial-list.ts`). */
	let limit = $state(LIST_START);
</script>

{#if tasks.length}
	<Card class="max-w-none p-0 overflow-hidden">
		{#each tasks.slice(0, limit) as task, i (task.id)}
			<div
				class="flex items-center gap-3 px-4 py-3 {i < tasks.length - 1
					? 'border-b border-gray-100 dark:border-gray-700'
					: ''}"
			>
				<a
					href="/tasks/{task.id}"
					class="flex-1 font-medium text-gray-800 dark:text-gray-200 hover:underline"
				>
					{task.title}
				</a>
				<ChecklistCount {task} />
				<span class="inline-flex items-center text-xs font-semibold shrink-0" data-status={task.status}>
					{t(`common.status.${task.status ?? 'open'}` as MessageKey)}
				</span>
				{#if task.dueDate}<span
						class="text-xs shrink-0 {isOverdue(task)
							? 'text-red-700 dark:text-red-400'
							: 'text-gray-500 dark:text-gray-400'}"
					>
						{formatTaskDate(task.dueDate, task.dueHasTime)}{#if isOverdue(task)}<span class="sr-only">
								, {t('tasks.details.overdue')}
							</span>{/if}
					</span>{/if}
				{#if task.priority}<span class="text-xs shrink-0" data-priority={task.priority ?? 0}>
						{t(`common.priorityShort.${task.priority}` as MessageKey)}
					</span>{/if}
			</div>
		{/each}
	</Card>
	<ShowMore total={tasks.length} bind:limit />
{:else}
	<div class="text-center py-10 text-gray-500 dark:text-gray-400">
		<CheckCircleOutline class="w-10 h-10 mx-auto mb-2" />
		<p>{t('views.list.empty')}</p>
	</div>
{/if}
