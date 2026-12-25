<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { Alert, Button, Checkbox, Label, Select } from 'flowbite-svelte';
	import Modal from '#lib/components/Modal.svelte';
	import { apiGetAuth, apiPostAuth } from '#lib/api.js';
	import { describeActivity } from '#lib/activity.js';
	import { errMessage } from '#lib/errors.js';
	import { fmt, t } from '#lib/i18n/index.js';
	import { localizeServerMessage } from '#lib/i18n/server-messages.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { UNDO_PERIODS, undoQuery, undoSummary, type UndoPeriod } from '#lib/token-undo.js';
	import type { UndoPreview, UndoResultItem } from '#lib/types-misc.js';

	interface Props {
		/** The API token whose changes to undo; `name` may be null for a deleted one. Render only while open. */
		token: { id: number; name: string | null };
		onclose: () => void;
		/** Called after changes were undone (e.g. to reload the token list). */
		ondone?: () => void;
	}
	let { token, onclose, ondone }: Props = $props();

	let period = $state<UndoPeriod>('day');
	let preview = $state<UndoPreview | null>(null);
	let loading = $state(false);
	let busy = $state(false);
	let error = $state('');
	const selected = new SvelteSet<number>();
	/** What became of each change after the last run, by activity entry id. */
	const results = new SvelteMap<number, UndoResultItem>();

	const periods = $derived(
		UNDO_PERIODS.map((value) => ({ value, name: t(`settings.undo.period.${value}`) }))
	);
	const name = $derived(token.name ?? preview?.tokenName ?? t('settings.undo.unnamed'));
	const undoable = $derived(preview?.items.filter((i) => i.status === 'undo') ?? []);

	/** Only the answer for the period chosen last is shown. */
	let latest = 0;
	async function load() {
		const mine = ++latest;
		loading = true;
		error = '';
		results.clear();
		try {
			const answer = await apiGetAuth<UndoPreview>(`/tokens/${token.id}/undo${undoQuery(period)}`);
			if (mine !== latest) return;
			preview = answer;
			selected.clear();
			for (const item of preview.items) if (item.status === 'undo') selected.add(item.entry.id);
		} catch (e: unknown) {
			if (mine !== latest) return;
			error = errMessage(e);
			preview = null;
		} finally {
			if (mine === latest) loading = false;
		}
	}

	onMount(load);

	function toggle(id: number, on: boolean) {
		if (on) selected.add(id);
		else selected.delete(id);
	}

	async function run() {
		if (!selected.size) return;
		busy = true;
		try {
			const items = await apiPostAuth<UndoResultItem[]>(`/tokens/${token.id}/undo`, {
				entryIds: [...selected]
			});
			results.clear();
			for (const r of items) results.set(r.entryId, r);
			selected.clear();
			const summary = undoSummary(items);
			showToast(t('settings.undo.summary', summary), summary.failed || summary.stopped ? 'error' : 'success');
			ondone?.();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		} finally {
			busy = false;
		}
	}

	function close() {
		if (!busy) onclose();
	}
</script>

<Modal
	title={t('settings.undo.title', { name })}
	open
	oncancel={(ev: Event) => {
		ev.preventDefault(); // the parent closes it through `onclose`
		close();
	}}
	size="lg"
	outsideclose
>
	<p class="text-sm text-gray-600 dark:text-gray-300 m-0">{t('settings.undo.intro')}</p>

	<div class="flex flex-wrap gap-3 items-end">
		<div>
			<Label for="undo-period" class="mb-1">{t('settings.undo.since')}</Label>
			<Select
				id="undo-period"
				placeholder=""
				class="w-56"
				bind:value={period}
				items={periods}
				disabled={busy}
				onchange={load}
			/>
		</div>
		<Button color="alternative" disabled={loading || busy} onclick={load}>
			{t('settings.undo.refresh')}
		</Button>
	</div>

	{#if error}
		<Alert color="red">{error}</Alert>
	{:else if loading && !preview}
		<p class="text-gray-500 dark:text-gray-400 m-0">{t('common.loading')}</p>
	{:else if preview && !preview.items.length}
		<p class="text-sm text-gray-500 dark:text-gray-400 m-0" data-testid="undo-empty">
			{t('settings.undo.empty')}
		</p>
	{:else if preview}
		{#if preview.more}
			<Alert color="yellow">{t('settings.undo.more')}</Alert>
		{/if}
		<ul
			class="list-none p-0 m-0 border border-gray-100 dark:border-gray-700 rounded-lg max-h-96 overflow-y-auto"
			data-testid="undo-list"
		>
			{#each preview.items as item, i (item.entry.id)}
				{const result = $derived(results.get(item.entry.id))}
				<li
					class="flex items-start gap-3 px-3 py-2 {i < preview.items.length - 1
						? 'border-b border-gray-100 dark:border-gray-700'
						: ''}"
					data-undo-status={result?.status ?? item.status}
				>
					{#if item.status === 'undo' && !result}
						<Checkbox
							checked={selected.has(item.entry.id)}
							disabled={busy || loading}
							onchange={(ev: Event) => toggle(item.entry.id, (ev.currentTarget as HTMLInputElement).checked)}
							aria-label={t('settings.undo.choose', { change: describeActivity(item.entry, t) })}
							class="mt-0.5"
						/>
					{/if}
					<div class="flex-1 min-w-0 text-sm">
						<p class="m-0 text-gray-900 dark:text-white break-words">{describeActivity(item.entry, t)}</p>
						<p class="m-0 text-xs text-gray-500 dark:text-gray-400">
							{fmt.dateTime(item.entry.createdAt)}
							{#if item.withNode}
								· {t('settings.undo.withNode')}
							{/if}
							{#if item.keptFields?.length}
								· {t('settings.undo.kept', { fields: item.keptFields.join(', ') })}
							{/if}
						</p>
						{#if result}
							<p
								class="m-0 text-xs font-medium {result.status === 'done'
									? 'tone-green'
									: result.status === 'skip'
										? 'tone-gray'
										: 'tone-red'}"
							>
								{result.status === 'skip' && result.reason
									? t(`settings.undo.reason.${result.reason}`)
									: t(`settings.undo.result.${result.status}`)}
								{#if result.message}· {localizeServerMessage(result.message)}{/if}
							</p>
						{:else if item.status === 'skip' && item.reason}
							<p class="m-0 text-xs tone-gray">{t(`settings.undo.reason.${item.reason}`)}</p>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
		<p class="text-xs text-gray-500 dark:text-gray-400 m-0">{t('settings.undo.hint')}</p>
	{/if}

	{#snippet footer()}
		<Button color="red" disabled={busy || loading || !selected.size} onclick={run} data-testid="undo-run">
			{t('settings.undo.run', { count: selected.size })}
		</Button>
		<Button color="alternative" disabled={busy} onclick={close}>{t('common.close')}</Button>
		{#if undoable.length && !selected.size && !results.size}
			<span class="text-xs text-gray-500 dark:text-gray-400">{t('settings.undo.noneChosen')}</span>
		{/if}
	{/snippet}
</Modal>
