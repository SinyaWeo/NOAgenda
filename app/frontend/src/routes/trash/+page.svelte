<script lang="ts">
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { onMount } from 'svelte';
	import { apiGetAuth, apiPostAuth, apiDeleteAuth } from '#lib/api.js';
	import { errMessage } from '#lib/errors.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { t, fmt } from '#lib/i18n/index.js';
	import type { MessageKey } from '#lib/i18n/messages/index.js';
	import type { TrashEntry } from '#lib/types.js';
	import type { IdeaTrashEntry } from '#lib/types-misc.js';
	import { Alert, Button, Card } from 'flowbite-svelte';

	let items = $state<TrashEntry[]>([]);
	let loaded = $state(false);
	let error = $state('');
	let busy = $state<number | null>(null);

	async function load() {
		try {
			const [nodes, ideas] = await Promise.all([
				apiGetAuth<TrashEntry[]>('/trash'),
				apiGetAuth<IdeaTrashEntry[]>('/ideas/trash')
			]);
			items = [
				...nodes,
				...ideas.map((i): TrashEntry => ({
					id: i.id,
					type: 'idea',
					title: i.text.length > 80 ? i.text.slice(0, 80) + '…' : i.text,
					parentId: null,
					deletedAt: i.deletedAt,
					deletedBy: { id: null, username: null },
					purgeAt: i.purgeAt,
					canPurge: true
				}))
			].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
			error = '';
		} catch (e) {
			error = errMessage(e, t('trash.loadFailed'));
		} finally {
			loaded = true;
		}
	}
	onMount(load);

	async function act(entry: TrashEntry, run: () => Promise<unknown>, ok: MessageKey, failed: MessageKey) {
		busy = entry.id;
		try {
			await run();
			showToast(t(ok), 'success');
			await load();
		} catch (e) {
			showToast(errMessage(e, t(failed)), 'error');
		} finally {
			busy = null;
		}
	}

	const restore = (e: TrashEntry) =>
		act(
			e,
			() => apiPostAuth(e.type === 'idea' ? `/ideas/${e.id}/restore` : `/trash/${e.id}/restore`, {}),
			'trash.restored',
			'trash.restoreFailed'
		);

	async function purge(e: TrashEntry) {
		if (!(await confirmDialog(t('trash.confirmPurge', { title: e.title ?? t('trash.untitled') })))) return;
		return act(
			e,
			() => apiDeleteAuth(e.type === 'idea' ? `/ideas/${e.id}/trash` : `/trash/${e.id}`),
			'trash.purged',
			'trash.purgeFailed'
		);
	}
</script>

<svelte:head>
	<title>{t('trash.title')}</title>
</svelte:head>

<div class="max-w-3xl">
	<PageHeader title={t('trash.title')} subtitle={t('trash.hint')} />
	{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}
	<Card class="max-w-none">
		{#if loaded && !items.length && !error}
			<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('trash.empty')}</p>
		{:else}
			<ul class="list-none p-0 m-0">
				{#each items as e, i (e.id)}
					<li
						class="py-3 flex items-start justify-between gap-3 {i < items.length - 1
							? 'border-b border-gray-100 dark:border-gray-700'
							: ''}"
						data-trash-type={e.type}
					>
						<div class="min-w-0">
							<p class="text-sm font-medium text-gray-900 dark:text-white m-0 break-words">
								{e.title ?? t('trash.untitled')}
								<span class="text-xs font-normal text-gray-500 dark:text-gray-400">
									· {t(`trash.type.${e.type}`)}
								</span>
							</p>
							<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
								{#if e.deletedBy.username}
									{t('trash.deleted', {
										when: fmt.dateTime(e.deletedAt),
										who: e.deletedBy.username
									})}
								{:else}
									{t('trash.deletedAt', { when: fmt.dateTime(e.deletedAt) })}
								{/if}
							</p>
							<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
								{t('trash.purgeAt', { when: fmt.dateTime(e.purgeAt) })}
							</p>
						</div>
						<div class="flex gap-2 shrink-0">
							<Button size="xs" disabled={busy !== null} onclick={() => restore(e)}>
								{t('trash.restore')}
							</Button>
							{#if e.canPurge}
								<Button size="xs" color="light" disabled={busy !== null} onclick={() => purge(e)}>
									{t('trash.purge')}
								</Button>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</Card>
</div>
