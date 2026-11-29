<script lang="ts">
	import { onMount } from 'svelte';
	import { apiGetAuth, MAX_PAGE_SIZE } from '#lib/api.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { groupByProject } from '#lib/project-groups.js';
	import { loadProjectNames } from '#lib/project-names.js';
	import type { RelationKind, Task, TaskRelation } from '#lib/types.js';
	import { relationLabel, RELATION_KINDS, type RelationCandidateGroup } from '#lib/types-task.js';
	import RelationsEditor from '#lib/components/RelationsEditor.svelte';
	import { Button, Input } from 'flowbite-svelte';

	let {
		taskId,
		subtasks,
		relations,
		onAddSubtask,
		onAddRelation,
		onDeleteRelation
	}: {
		taskId: number;
		subtasks: Task[];
		relations: TaskRelation[];
		onAddSubtask: (title: string) => Promise<boolean>;
		onAddRelation: (relatedTaskId: number, kind: RelationKind) => Promise<boolean>;
		onDeleteRelation: (kind: RelationKind, relatedTaskId: number) => void;
	} = $props();

	let newSubtaskTitle = $state('');

	// Tasks the user can link to, grouped like the Tasks view: personal first, then by project.
	let allTasks = $state<Task[]>([]);
	let projectNames = $state<Record<number, string>>({});
	onMount(async () => {
		const [list, names] = await Promise.all([
			apiGetAuth<Task[]>(`/tasks?sort=title&order=asc&limit=${MAX_PAGE_SIZE}`).catch((): Task[] => []),
			loadProjectNames()
		]);
		allTasks = list;
		projectNames = names;
	});

	// Per-task input must not leak from the task we just left.
	$effect(() => {
		void taskId;
		newSubtaskTitle = '';
	});

	/** Tasks to link to, grouped by project (personal ones first). */
	const candidates = $derived<RelationCandidateGroup[]>(
		groupByProject(allTasks, projectNames).map((g) => ({
			key: g.projectId ?? 'personal',
			label: g.projectId != null ? g.name : t('views.tasks.noProject'),
			options: g.tasks.map((task) => ({ id: task.id, label: `${task.title} (#${task.id})` }))
		}))
	);

	const LABEL = 'block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1';
	const SECTION = 'mt-4 pt-4 border-t border-gray-100 dark:border-gray-700';

	async function submitSubtask(e: SubmitEvent) {
		e.preventDefault();
		if (!newSubtaskTitle.trim()) return;
		if (await onAddSubtask(newSubtaskTitle)) newSubtaskTitle = '';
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
	<form onsubmit={submitSubtask} class="flex items-center gap-2">
		<Input
			type="text"
			size="sm"
			bind:value={newSubtaskTitle}
			placeholder={t('tasks.subtasks.placeholder')}
			class="flex-1"
		/>
		<Button type="submit" size="xs">{t('common.add')}</Button>
	</form>
</section>

<section class={SECTION}>
	<RelationsEditor
		nodeId={taskId}
		{relations}
		kinds={RELATION_KINDS}
		{candidates}
		labelOf={relationLabel}
		hrefOf={(id) => `/tasks/${id}`}
		fallbackOf={(id) => t('tasks.relations.taskFallback', { id })}
		texts={{
			title: 'tasks.relations.title',
			empty: 'tasks.relations.empty',
			remove: 'tasks.relations.remove',
			selectPlaceholder: 'tasks.relations.selectPlaceholder'
		}}
		onAdd={onAddRelation}
		onDelete={onDeleteRelation}
	/>
</section>
