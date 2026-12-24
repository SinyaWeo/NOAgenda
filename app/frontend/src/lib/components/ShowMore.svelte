<script lang="ts">
	import { t } from '#lib/i18n/index.js';
	import { Button } from 'flowbite-svelte';

	let {
		total,
		limit = $bindable(),
		class: klass = 'my-4'
	}: {
		/** How many there are. */
		total: number;
		/** How many are drawn; each click doubles it. */
		limit: number;
		class?: string;
	} = $props();
</script>

{#if total > limit}
	<div
		class="flex flex-wrap items-center justify-center gap-3 text-sm text-gray-500 dark:text-gray-400 {klass}"
	>
		<span>{t('views.showMore.shown', { shown: limit, total })}</span>
		<Button size="xs" color="light" onclick={() => (limit *= 2)}>
			{t('views.showMore.more', { count: Math.min(limit, total - limit) })}
		</Button>
	</div>
{/if}
