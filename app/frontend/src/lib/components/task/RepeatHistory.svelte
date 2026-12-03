<script lang="ts">
	import { t, fmt } from '#lib/i18n/index.js';
	import { apiGetAuth } from '#lib/api.js';
	import type { CompletionHistory } from '#lib/types.js';

	/** `version` changes whenever the task does (e.g. its updatedAt), which is when a new completion may exist. */
	let { taskId, version }: { taskId: number; version?: string } = $props();

	let history = $state<CompletionHistory | null>(null);
	let failed = $state(false);

	$effect(() => {
		void version;
		const id = taskId;
		let current = true;
		apiGetAuth<CompletionHistory>(`/tasks/${id}/completions`)
			.then((h) => {
				if (current) {
					history = h;
					failed = false;
				}
			})
			.catch(() => {
				if (current) failed = true;
			});
		return () => {
			current = false;
		};
	});

	/** How many of the latest checklist cycles the bar strip shows (oldest on the left). */
	const BARS = 14;
	const cycles = $derived(
		(history?.items ?? [])
			.filter((c) => c.itemsTotal != null)
			.slice(0, BARS)
			.reverse()
	);
	const ratio = (c: CompletionHistory['items'][number]) =>
		c.itemsTotal ? Math.min(1, (c.itemsDone ?? 0) / c.itemsTotal) : 0;

	const onTime = (c: CompletionHistory['items'][number]) =>
		!c.dueDate || new Date(c.completedAt).getTime() <= new Date(c.dueDate).getTime() + 12 * 3600_000;
</script>

{#if failed}
	<p class="text-xs text-red-500 m-0">{t('tasks.repeat.history.loadFailed')}</p>
{:else if history && history.total > 0}
	<div>
		<div class="flex items-baseline gap-3 flex-wrap mb-2">
			<p class="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide m-0">
				{t('tasks.repeat.history.title')}
			</p>
			<span class="text-xs text-gray-500 dark:text-gray-400">
				{t('tasks.repeat.history.total', { count: history.total })}
			</span>
			{#if history.streak > 1}
				<span class="text-xs text-green-600">
					{t('tasks.repeat.history.streak', { count: history.streak })}
				</span>
			{/if}
			{#if history.successRate != null}
				<span class="text-xs text-gray-700 dark:text-gray-300">
					{t('tasks.repeat.history.successRate', {
						rate: fmt.number(Math.round(history.successRate * 100))
					})}
				</span>
			{/if}
		</div>
		{#if cycles.length > 1}
			<div class="flex items-end gap-1 h-8 mb-2" role="img" aria-label={t('tasks.repeat.history.recent')}>
				{#each cycles as c (c.id)}
					<span
						class="w-2 rounded-sm bg-gray-400 dark:bg-gray-500"
						style:height="{Math.max(8, ratio(c) * 100)}%"
						title="{fmt.date(c.completedAt)}: {t('tasks.repeat.history.items', {
							done: c.itemsDone ?? 0,
							total: c.itemsTotal ?? 0
						})}"
					></span>
				{/each}
			</div>
		{/if}
		<ul class="list-none p-0 m-0 flex flex-col gap-1 max-h-48 overflow-auto">
			{#each history.items as c (c.id)}
				<li class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
					<span>{fmt.dateTime(c.completedAt)}</span>
					{#if c.dueDate}<span class="text-xs text-gray-500 dark:text-gray-400">
							({t('tasks.repeat.history.dueFor', { date: fmt.date(c.dueDate) })})
						</span>{/if}
					{#if c.itemsTotal != null}<span class="text-xs text-gray-700 dark:text-gray-300">
							{t('tasks.repeat.history.items', { done: c.itemsDone ?? 0, total: c.itemsTotal })}
						</span>{/if}
					<span class="text-xs {onTime(c) ? 'text-green-600' : 'text-red-500'}">
						{onTime(c) ? t('tasks.repeat.history.onTime') : t('tasks.repeat.history.late')}
					</span>
				</li>
			{/each}
		</ul>
	</div>
{/if}
