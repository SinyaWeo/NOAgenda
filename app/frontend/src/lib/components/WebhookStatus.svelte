<script lang="ts">
	import { localizeServerMessage } from '#lib/i18n/server-messages.js';
	import { apiPostAuth, apiPutAuth } from '#lib/api.js';
	import { demoMode } from '#lib/appConfig.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { t, fmt } from '#lib/i18n/index.js';
	import type { WebhookInfo } from '#lib/types.js';
	import { Button } from 'flowbite-svelte';

	/** What a webhook did last, plus "send test" and (for a switched-off one) "turn on again" or "pause". */
	let { webhook, onChanged }: { webhook: WebhookInfo; onChanged: () => void | Promise<void> } = $props();

	let busy = $state(false);
	/** Dropped deliveries are worth showing for a while; nothing marks them as seen. */
	const DROPPED_SHOWN_MS = 7 * 24 * 60 * 60 * 1000;
	const droppedAt = $derived(
		webhook.droppedAt && Date.now() - new Date(webhook.droppedAt).getTime() < DROPPED_SHOWN_MS
			? webhook.droppedAt
			: null
	);

	async function sendTest() {
		busy = true;
		try {
			const r = await apiPostAuth<{ ok: boolean; status: number | null; error: string | null }>(
				`/webhooks/${webhook.id}/test`,
				{}
			);
			showToast(
				r.ok
					? t('settings.webhooks.testOk', { status: r.status ?? '' })
					: t('settings.webhooks.testFailed', { error: localizeServerMessage(r.error ?? '') }),
				r.ok ? 'success' : 'error'
			);
			await onChanged();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		} finally {
			busy = false;
		}
	}

	async function setActive(active: boolean) {
		busy = true;
		try {
			await apiPutAuth(`/webhooks/${webhook.id}`, { active });
			await onChanged();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		} finally {
			busy = false;
		}
	}
</script>

<div class="flex items-center gap-2 flex-wrap text-xs text-gray-500 dark:text-gray-400">
	{#if !webhook.active}
		<span class="text-xs font-medium tone-red">{t('settings.webhooks.statusOff')}</span>
		{#if webhook.suspendedAt}
			<span data-testid="webhook-suspended">
				{t('settings.webhooks.suspendedHint', { date: fmt.dateTime(webhook.suspendedAt) })}
			</span>
		{/if}
	{/if}
	{#if webhook.stopped}
		<span class="text-xs font-medium tone-red">
			{t('projects.webhooks.stopped', { name: webhook.author?.username ?? t('common.unknown') })}
		</span>
	{:else if webhook.author}
		<span>{t('projects.webhooks.author', { name: webhook.author.username })}</span>
	{:else if webhook.projectId != null}
		<span>{t('projects.webhooks.noAuthor')}</span>
	{/if}
	{#if webhook.lastDeliveryAt}
		{#if webhook.lastError}
			<span class="text-xs font-medium tone-yellow">{t('settings.webhooks.statusFailed')}</span>
			<span>{localizeServerMessage(webhook.lastError)}</span>
		{:else}
			<span class="text-xs font-medium tone-green">{webhook.lastStatus ?? 'OK'}</span>
		{/if}
		<span>{fmt.dateTime(webhook.lastDeliveryAt)}</span>
	{:else}
		<span>{t('settings.webhooks.statusNever')}</span>
	{/if}
	{#if droppedAt}
		<span class="tone-yellow" data-testid="webhook-dropped">
			{t('settings.webhooks.dropped', { date: fmt.dateTime(droppedAt) })}
		</span>
	{/if}
	<Button size="xs" color="light" disabled={busy} onclick={sendTest}>{t('settings.webhooks.test')}</Button>
	{#if !webhook.active || webhook.stopped}
		<Button size="xs" color="light" disabled={busy} onclick={() => setActive(true)}>
			{t('settings.webhooks.enable')}
		</Button>
	{:else if !demoMode.current}
		<Button size="xs" color="light" disabled={busy} onclick={() => setActive(false)}>
			{t('settings.webhooks.pause')}
		</Button>
	{/if}
</div>
