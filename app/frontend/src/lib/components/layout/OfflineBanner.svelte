<script lang="ts">
	import { network } from '#lib/network.svelte.js';
	import { outbox } from '#lib/outbox.svelte.js';
	import { fmt, t } from '#lib/i18n/index.js';
</script>

{#if !network.online}
	<div
		role="status"
		class="tone-yellow bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-3 md:px-5 py-1.5 text-sm"
		data-testid="offline-banner"
	>
		{network.staleSince === null
			? t('offline.banner')
			: t('offline.bannerSince', { time: fmt.dateTime(new Date(network.staleSince)) })}
		{#if outbox.entries.length > 0}
			<span class="tone-gray">{t('offline.pending', { count: outbox.entries.length })}</span>
		{/if}
	</div>
{/if}
