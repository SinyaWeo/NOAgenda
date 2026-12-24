<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { errMessage } from '#lib/errors.js';
	import { onMount } from 'svelte';
	import { apiGetAuth, apiPostAuth, apiDeleteAuth } from '#lib/api.js';
	import type { WebhookInfo } from '#lib/types.js';
	import { demoMode } from '#lib/appConfig.svelte.js';
	import WebhookStatus from '#lib/components/WebhookStatus.svelte';
	import { Alert, Button, Card, Input, Label, Select } from 'flowbite-svelte';
	import { LinkOutline } from 'flowbite-svelte-icons';

	let webhooks = $state<WebhookInfo[]>([]);
	let loading = $state(true);
	let error = $state('');
	let success = $state('');
	let saving = $state(false);
	let newUrl = $state('');
	let newEvent = $state('task.created');
	let newSecret = $state('');
	const EVENT_OPTIONS = [
		'task.created',
		'task.updated',
		'task.deleted',
		'project.created',
		'project.updated',
		'project.deleted',
		'comment.created'
	];

	onMount(load);

	async function load() {
		loading = true;
		try {
			webhooks = await apiGetAuth<WebhookInfo[]>('/webhooks');
		} catch (e: unknown) {
			error = errMessage(e);
		} finally {
			loading = false;
		}
	}

	async function create(e: SubmitEvent) {
		e.preventDefault();
		if (!newUrl.trim()) return;
		saving = true;
		error = '';
		success = '';
		try {
			await apiPostAuth('/webhooks', {
				url: newUrl,
				event: newEvent,
				secret: newSecret || undefined,
				active: true
			});
			newUrl = '';
			newSecret = '';
			success = t('settings.webhooks.created');
			await load();
		} catch (e: unknown) {
			error = errMessage(e);
		} finally {
			saving = false;
		}
	}

	async function remove(id: number) {
		if (!(await confirmDialog(t('settings.webhooks.confirmDelete')))) return;
		try {
			await apiDeleteAuth(`/webhooks/${id}`);
			await load();
		} catch (e: unknown) {
			error = errMessage(e);
		}
	}
</script>

<PageHeader
	title={t('settings.webhooks.title')}
	back={{ href: '/user/settings', label: t('settings.back') }}
	subtitle={t('settings.webhooks.intro')}
/>

<!-- Same width as the dashboard's notes card: full width, half from lg up. -->
<div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
	<div class="min-w-0">
		{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}
		{#if success}<Alert color="green" class="mb-4">{success}</Alert>{/if}

		{#if demoMode.current}
			<Alert color="yellow" class="mb-4">{t('settings.webhooks.demo')}</Alert>
		{:else}
			<Card class="max-w-none mb-4">
				<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-3">
					{t('settings.webhooks.addTitle')}
				</h2>
				<form onsubmit={create} class="flex flex-col gap-4">
					<div>
						<Label for="wh-url" class="mb-1">
							{t('settings.webhooks.url')} <span class="text-red-700 dark:text-red-400">*</span>
						</Label>
						<Input
							id="wh-url"
							type="url"
							bind:value={newUrl}
							placeholder="https://example.com/hook"
							required
						/>
					</div>
					<div class="grid grid-cols-2 gap-4">
						<div>
							<Label for="wh-event" class="mb-1">{t('settings.webhooks.event')}</Label>
							<Select placeholder="" id="wh-event" bind:value={newEvent}>
								<option value="*">{t('settings.webhooks.allEvents')}</option>
								{#each EVENT_OPTIONS as ev (ev)}<option value={ev}>{ev}</option>{/each}
							</Select>
						</div>
						<div>
							<Label for="wh-secret" class="mb-1">
								{t('settings.webhooks.secret')}
								<span class="text-xs text-gray-500 dark:text-gray-400">({t('common.optional')})</span>
							</Label>
							<Input
								id="wh-secret"
								type="text"
								bind:value={newSecret}
								placeholder={t('settings.webhooks.secretPlaceholder')}
							/>
						</div>
					</div>
					<div>
						<Button type="submit" disabled={saving || !newUrl.trim()}>
							{saving ? t('settings.webhooks.creating') : t('settings.webhooks.create')}
						</Button>
					</div>
				</form>
			</Card>
		{/if}

		{#if loading}
			<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
		{:else if webhooks.length}
			<Card class="max-w-none p-0 overflow-hidden">
				{#each webhooks as wh, i (wh.id)}
					<div
						class="flex items-center gap-3 px-4 py-3 {i < webhooks.length - 1
							? 'border-b border-gray-100 dark:border-gray-700'
							: ''}"
					>
						<div class="flex-1 min-w-0 flex flex-col gap-1">
							<p class="font-medium text-sm text-gray-900 dark:text-white m-0 break-all">
								{wh.url}
							</p>
							<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
								{#each t( 'settings.webhooks.eventLine', { event: '\u0001', state: wh.active ? t('settings.webhooks.active') : t('settings.webhooks.inactive') } ).split('\u0001') as part, pi (pi)}{#if pi > 0}<strong>
											{wh.event}
										</strong>{/if}{part}{/each}
							</p>
							<WebhookStatus webhook={wh} onChanged={load} />
						</div>
						<Button size="sm" color="red" outline onclick={() => remove(wh.id)}>{t('common.delete')}</Button>
					</div>
				{/each}
			</Card>
		{:else}
			<div class="text-center py-10 text-gray-500 dark:text-gray-400">
				<LinkOutline class="w-10 h-10 mx-auto mb-2" />
				<p>{t('settings.webhooks.empty')}</p>
			</div>
		{/if}
	</div>
</div>
