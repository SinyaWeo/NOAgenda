<script lang="ts">
	import { giveBack } from '#lib/draft.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { searchTasks } from '#lib/relation-search.js';
	import type { RelationKind, Task, TaskRelation } from '#lib/types.js';
	import { relationLabel, RELATION_KINDS } from '#lib/types-task.js';
	import RelationsEditor from '#lib/components/RelationsEditor.svelte';
	import { Button, Input } from 'flowbite-svelte';

	let {
		taskId,
		subtasks,
		relations,
		onAddSubtask,
		onAddRelation,
		onDeleteRelation,
		canWrite
	}: {
		taskId: number;
		subtasks: Task[];
		relations: TaskRelation[];
		onAddSubtask: (title: string) => Promise<boolean>;
		onAddRelation: (relatedTaskId: number, kind: RelationKind) => Promise<boolean>;
		onDeleteRelation: (kind: RelationKind, relatedTaskId: number, fromId: number) => void;
		/** A reader sees the lists without anything to add or remove. */
		canWrite: boolean;
	} = $props();

	let newSubtaskTitle = $state('');
	let adding = $state(false);

	// Per-task input must not leak from the task we just left.
	$effect(() => {
		void taskId;
		newSubtaskTitle = '';
	});

	const LABEL = 'block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1';
	const SECTION = 'mt-4 pt-4 border-t border-gray-100 dark:border-gray-700';

	async function submitSubtask(e: SubmitEvent) {
		e.preventDefault();
		const title = newSubtaskTitle.trim();
		if (!title || adding) return;
		adding = true;
		newSubtaskTitle = '';
		try {
			if (!(await onAddSubtask(title))) newSubtaskTitle = giveBack(title, newSubtaskTitle);
		} finally {
			adding = false;
		}
	}
</script>

<section class={SECTION}>
	<h2 class={LABEL}>{t('tasks.subtasks.title')}</h2>
	{#if subtasks.length}
		<div class="mb-2">
			{#each subtasks as sub, i (sub.id)}
				<div
					class="flex items-center gap-3 py-2 {i < subtasks.length - 1
						? 'border-b border-gray-100 dark:border-gray-700'
						: ''}"
				>
					<a
						href="/tasks/{sub.id}"
						class="flex-1 text-sm font-medium text-gray-800 dark:text-gray-200 hover:underline"
					>
						{sub.title}
					</a>
					<span
						class="inline-flex items-center text-xs font-semibold shrink-0"
						data-status={sub.status ?? 'open'}
					>
						{t(`common.status.${sub.status ?? 'open'}` as MessageKey)}
					</span>
				</div>
			{/each}
		</div>
	{:else}
		<p class="text-sm text-gray-500 dark:text-gray-400 mb-2">{t('tasks.subtasks.empty')}</p>
	{/if}
	{#if canWrite}<form onsubmit={submitSubtask} class="flex items-center gap-2">
			<Input
				type="text"
				size="sm"
				bind:value={newSubtaskTitle}
				placeholder={t('tasks.subtasks.placeholder')}
				aria-label={t('tasks.subtasks.placeholder')}
				maxlength={255}
				class="flex-1"
			/>
			<Button type="submit" size="xs" disabled={adding}>{t('common.add')}</Button>
		</form>{/if}
</section>

<section class={SECTION}>
	<RelationsEditor
		nodeId={taskId}
		{relations}
		kinds={RELATION_KINDS}
		search={searchTasks}
		labelOf={relationLabel}
		hrefOf={(id) => `/tasks/${id}`}
		fallbackOf={(id) => t('tasks.relations.taskFallback', { id })}
		texts={{
			title: 'tasks.relations.title',
			empty: 'tasks.relations.empty',
			remove: 'tasks.relations.remove',
			selectPlaceholder: 'tasks.relations.selectPlaceholder'
		}}
		canEdit={canWrite}
		onAdd={onAddRelation}
		onDelete={onDeleteRelation}
	/>
</section>
