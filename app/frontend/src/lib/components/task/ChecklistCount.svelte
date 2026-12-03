<script lang="ts">
	import { t } from '#lib/i18n/index.js';
	import type { Task } from '#lib/types.js';

	/** "3/5" next to a checklist task's title (a counter: neutral text, no status colour). */
	let { task, class: className = '' }: { task: Task; class?: string } = $props();

	const count = $derived(
		task.isChecklist && task.checklistCount?.total
			? { done: task.checklistCount.done, total: task.checklistCount.total }
			: null
	);
</script>

{#if count}
	<span
		class="shrink-0 text-xs tabular-nums text-gray-500 dark:text-gray-400 {className}"
		title={t('tasks.checklist.countLabel', count)}
		aria-label={t('tasks.checklist.countLabel', count)}
	>
		{t('tasks.checklist.count', count)}
	</span>
{/if}
