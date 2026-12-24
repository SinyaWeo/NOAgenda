<script lang="ts">
	import { network } from '#lib/network.svelte.js';
	import { Button } from 'flowbite-svelte';
	import { dismissRefused, outbox } from '#lib/outbox.svelte.js';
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
{:else if outbox.stuck && outbox.entries.length > 0}
	<div
		role="status"
		class="tone-yellow bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-3 md:px-5 py-1.5 text-sm"
		data-testid="outbox-stuck"
	>
		{t('offline.stuck', { count: outbox.entries.length })}
	</div>
{/if}
{#if outbox.refused.length > 0}
	<section
		class="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-3 md:px-5 py-2 text-sm"
		aria-label={t('offline.refusedTitle')}
		data-testid="outbox-refused"
	>
		<div class="flex items-start justify-between gap-3">
			<p class="tone-red m-0">{t('offline.refusedTitle')}</p>
			<Button size="xs" color="light" class="shrink-0" onclick={dismissRefused}>{t('common.close')}</Button>
		</div>
		<ul class="list-none m-0 mt-1 p-0 max-h-40 overflow-auto text-gray-800 dark:text-gray-200">
			{#each outbox.refused as text, i (i)}
				<li class="whitespace-pre-wrap break-words py-0.5">{text}</li>
			{/each}
		</ul>
	</section>
{/if}
