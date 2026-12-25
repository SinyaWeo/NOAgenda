<script lang="ts">
	import { onMount } from 'svelte';
	import { Alert, Button, Card, Input, Label, Select } from 'flowbite-svelte';
	import { LinkOutline } from 'flowbite-svelte-icons';
	import { apiDeleteAuth, apiGetAuth, apiPostAuth, apiPutAuth } from '#lib/api.js';
	import { demoMode } from '#lib/appConfig.svelte.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { WebhookInfo } from '#lib/types.js';
	import {
		emptyWebhook,
		eventOptions,
		lacksSecret,
		webhookChanges,
		webhookForm,
		type WebhookForm
	} from '#lib/webhooks.js';
	import WebhookStatus from './WebhookStatus.svelte';

	/** The webhooks of a project, or (without `projectId`) the user's own: add, change, pause, test and delete. */
	let { projectId, empty }: { projectId?: number; empty: string } = $props();

	let webhooks = $state<WebhookInfo[]>([]);
	let loading = $state(true);
	let error = $state('');
	let fresh = $state<WebhookForm>(emptyWebhook());
	let creating = $state(false);
	/** Why the new webhook was refused; said at its form. */
	let refused = $state('');
	/** The webhook being changed, with the form's values. */
	let editing = $state<{ webhook: WebhookInfo; form: WebhookForm; saving: boolean; refused: string } | null>(
		null
	);

	async function load() {
		webhooks = await apiGetAuth<WebhookInfo[]>(
			projectId === undefined ? '/webhooks' : `/webhooks?projectId=${projectId}`
		);
	}

	/** After a change that went through: a list that cannot be read again is no failure of the change. */
	async function reload() {
		try {
			await load();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}

	onMount(async () => {
		try {
			await load();
		} catch (e: unknown) {
			error = errMessage(e);
		} finally {
			loading = false;
		}
	});

	async function create(e: SubmitEvent) {
		e.preventDefault();
		if (creating || !fresh.url.trim()) return;
		creating = true;
		refused = '';
		try {
			await apiPostAuth('/webhooks', {
				url: fresh.url.trim(),
				event: fresh.event,
				secret: fresh.secret || undefined,
				...(projectId === undefined ? {} : { projectId })
			});
			fresh = emptyWebhook();
			showToast(t('settings.webhooks.created'));
			await reload();
		} catch (e: unknown) {
			refused = errMessage(e);
		} finally {
			creating = false;
		}
	}

	/** Open the form of a webhook; what was typed in that of another is not thrown away without a question. */
	async function edit(webhook: WebhookInfo) {
		if (editing?.saving) return;
		if (
			editing &&
			Object.keys(webhookChanges(editing.webhook, editing.form)).length &&
			!(await confirmDialog(t('common.discard.question'), { confirmLabel: t('common.discard.confirm') }))
		)
			return;
		editing = { webhook, form: webhookForm(webhook), saving: false, refused: '' };
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		if (!editing || editing.saving) return;
		const { webhook, form } = editing;
		if (lacksSecret(webhook, form)) {
			editing.refused = t('settings.webhooks.secretAgain');
			return;
		}
		const changes = webhookChanges(webhook, form);
		if (!Object.keys(changes).length) {
			if (!webhook.stopped) {
				editing = null;
				return;
			}
			// Whoever saves a stopped one takes it over, as the form says, also without a change.
			changes.event = form.event;
		}
		editing.saving = true;
		editing.refused = '';
		try {
			await apiPutAuth(`/webhooks/${webhook.id}`, changes);
			editing = null;
			showToast(t('settings.webhooks.saved'));
			await reload();
		} catch (e: unknown) {
			if (editing) editing = { ...editing, saving: false, refused: errMessage(e) };
		}
	}

	async function remove(webhook: WebhookInfo) {
		if (!(await confirmDialog(t('settings.webhooks.confirmDelete', { url: webhook.url })))) return;
		try {
			await apiDeleteAuth(`/webhooks/${webhook.id}`);
			await reload();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}
</script>

{#snippet fields(form: WebhookForm, id: string, webhook: WebhookInfo | null, problem: string)}
	<div>
		<Label for="{id}-url" class="mb-1">
			{t('settings.webhooks.url')} <span class="text-red-700 dark:text-red-400">*</span>
		</Label>
		<Input
			id="{id}-url"
			type="url"
			bind:value={form.url}
			placeholder="https://example.com/hook"
			maxlength={2048}
			required
		/>
	</div>
	<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
		<div>
			<Label for="{id}-event" class="mb-1">{t('settings.webhooks.event')}</Label>
			<Select placeholder="" id="{id}-event" bind:value={form.event}>
				<option value="*">{t('settings.webhooks.allEvents')}</option>
				{#each eventOptions(webhook?.event) as ev (ev)}<option value={ev}>{ev}</option>{/each}
			</Select>
		</div>
		<div>
			<Label for="{id}-secret" class="mb-1">
				{t('settings.webhooks.secret')}
				<span class="text-xs text-gray-500 dark:text-gray-400">({t('common.optional')})</span>
			</Label>
			<Input
				id="{id}-secret"
				type="text"
				autocomplete="off"
				bind:value={form.secret}
				maxlength={255}
				disabled={form.clearSecret}
				placeholder={t(
					webhook?.hasSecret ? 'settings.webhooks.secretKept' : 'settings.webhooks.secretPlaceholder'
				)}
			/>
			{#if webhook && lacksSecret(webhook, form)}
				<p class="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-0" data-testid="webhook-secret-again">
					{t('settings.webhooks.secretAgain')}
				</p>
			{/if}
			{#if webhook?.hasSecret}
				<label class="flex items-center gap-2 mt-1 text-xs text-gray-600 dark:text-gray-300">
					<input type="checkbox" bind:checked={form.clearSecret} onchange={() => (form.secret = '')} />
					{t('settings.webhooks.secretRemove')}
				</label>
			{/if}
		</div>
	</div>
	{#if problem}<Alert color="red">{problem}</Alert>{/if}
{/snippet}

{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}

{#if demoMode.current}
	<Alert color="yellow" class="mb-4">{t('settings.webhooks.demo')}</Alert>
{:else}
	<Card class="max-w-none mb-4">
		<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-3">
			{t('settings.webhooks.addTitle')}
		</h2>
		<form onsubmit={create} class="flex flex-col gap-4">
			{@render fields(fresh, 'wh', null, refused)}
			<div>
				<Button type="submit" disabled={creating || !fresh.url.trim()}>
					{creating ? t('settings.webhooks.creating') : t('settings.webhooks.create')}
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
				class="flex flex-wrap items-center gap-3 px-4 py-3 {i < webhooks.length - 1
					? 'border-b border-gray-100 dark:border-gray-700'
					: ''}"
				data-testid="webhook-row"
			>
				{#if editing?.webhook.id === wh.id}
					<form onsubmit={save} class="basis-full flex flex-col gap-4" data-testid="webhook-edit">
						{@render fields(editing.form, 'wh-edit', wh, editing.refused)}
						{#if wh.stopped}
							<Alert color="yellow" data-testid="webhook-restarts">
								{t(wh.active ? 'projects.webhooks.restarts' : 'projects.webhooks.takesOver')}
							</Alert>
						{/if}
						<div class="flex gap-2">
							<Button type="submit" size="sm" disabled={editing.saving || !editing.form.url.trim()}>
								{t('common.save')}
							</Button>
							<Button
								size="sm"
								color="alternative"
								disabled={editing.saving}
								onclick={() => (editing = null)}
							>
								{t('common.cancel')}
							</Button>
						</div>
					</form>
				{:else}
					<div class="flex-1 min-w-48 flex flex-col gap-1">
						<p class="font-medium text-sm text-gray-900 dark:text-white m-0 break-all">{wh.url}</p>
						<p class="text-xs text-gray-500 dark:text-gray-400 m-0" data-testid="webhook-event">
							{t('settings.webhooks.eventLine', {
								event: wh.event === '*' ? t('settings.webhooks.allEvents') : wh.event
							})}
							{#if wh.hasSecret}· {t('settings.webhooks.signed')}{/if}
						</p>
						<WebhookStatus webhook={wh} onChanged={reload} />
					</div>
					{#if !demoMode.current}
						<Button
							size="sm"
							color="light"
							aria-label={t('settings.webhooks.editOne', { url: wh.url })}
							disabled={editing?.saving}
							onclick={() => edit(wh)}
						>
							{t('common.edit')}
						</Button>
					{/if}
					<Button
						size="sm"
						color="red"
						outline
						aria-label={t('settings.webhooks.deleteOne', { url: wh.url })}
						onclick={() => remove(wh)}
					>
						{t('common.delete')}
					</Button>
				{/if}
			</div>
		{/each}
	</Card>
{:else if !error}
	<div class="text-center py-10 text-gray-500 dark:text-gray-400">
		<LinkOutline class="w-10 h-10 mx-auto mb-2" />
		<p>{empty}</p>
	</div>
{/if}
