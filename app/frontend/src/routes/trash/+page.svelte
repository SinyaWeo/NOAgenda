<script lang="ts">
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { onMount } from 'svelte';
	import { apiPostAuth, apiDeleteAuth } from '#lib/api.js';
	import { mergeTrash, readTrash } from '#lib/trash.js';
	import { errMessage } from '#lib/errors.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { t, fmt } from '#lib/i18n/index.js';
	import type { MessageKey } from '#lib/i18n/messages/index.js';
	import type { TrashEntry } from '#lib/types.js';
	import { documentsPath } from '#lib/documents.js';
	import type { DocumentTrashEntry, IdeaTrashEntry } from '#lib/types-misc.js';
	import { Alert, Button, Card } from 'flowbite-svelte';

	let items = $state<TrashEntry[]>([]);
	let loaded = $state(false);
	let error = $state('');
	let busy = $state<string | null>(null);
	/** There are older entries than those shown. */
	let more = $state(false);
	let loadingMore = $state(false);

	const ideaEntry = (i: IdeaTrashEntry): TrashEntry => ({
		id: i.id,
		type: 'idea',
		title: i.text.length > 80 ? i.text.slice(0, 80) + '…' : i.text,
		parentId: null,
		deletedAt: i.deletedAt,
		deletedBy: { id: null, username: null },
		purgeAt: i.purgeAt,
		canPurge: true
	});

	const documentEntry = (d: DocumentTrashEntry): TrashEntry => ({
		id: d.id,
		type: 'document',
		title: d.title,
		of: d.node,
		parentId: null,
		deletedAt: d.deletedAt,
		deletedBy: d.deletedBy,
		purgeAt: d.purgeAt,
		canPurge: d.canPurge
	});
	/** Documents have numbers of their own. */
	const keyOf = (e: TrashEntry) => `${e.type}-${e.id}`;
	/** Where the API takes an entry back, and deletes it for good. */
	const routes = (e: TrashEntry) => {
		if (e.of) {
			const path = `${documentsPath(e.of.type, e.of.id)}/${e.id}`;
			return { restore: `${path}/restore`, purge: `${path}/trash` };
		}
		return e.type === 'idea'
			? { restore: `/ideas/${e.id}/restore`, purge: `/ideas/${e.id}/trash` }
			: { restore: `/trash/${e.id}/restore`, purge: `/trash/${e.id}` };
	};

	/** How many pages are shown; a reload after a change keeps them. */
	let pages = 1;

	async function load(count = pages) {
		try {
			const [nodes, ideas, documents] = await Promise.all([
				readTrash<TrashEntry>('/trash', count),
				readTrash<IdeaTrashEntry>('/ideas/trash', count),
				readTrash<DocumentTrashEntry>('/documents/trash', count)
			]);
			const found = mergeTrash(
				{ items: nodes.items, more: nodes.more },
				{ items: ideas.items.map(ideaEntry), more: ideas.more },
				{ items: documents.items.map(documentEntry), more: documents.more }
			);
			items = found.items;
			more = found.more;
			pages = count;
			error = '';
		} catch (e) {
			error = errMessage(e, t('trash.loadFailed'));
		} finally {
			loaded = true;
		}
	}
	onMount(() => load());

	async function loadMore() {
		loadingMore = true;
		await load(pages + 1);
		loadingMore = false;
	}

	async function act(entry: TrashEntry, run: () => Promise<unknown>, ok: MessageKey, failed: MessageKey) {
		busy = keyOf(entry);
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
		act(e, () => apiPostAuth(routes(e).restore, {}), 'trash.restored', 'trash.restoreFailed');

	async function purge(e: TrashEntry) {
		if (!(await confirmDialog(t('trash.confirmPurge', { title: e.title ?? t('trash.untitled') })))) return;
		return act(e, () => apiDeleteAuth(routes(e).purge), 'trash.purged', 'trash.purgeFailed');
	}
</script>

<div class="max-w-3xl">
	<PageHeader title={t('trash.title')} subtitle={t('trash.hint')} />
	{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}
	<Card class="max-w-none">
		{#if loaded && !items.length && !error}
			<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('trash.empty')}</p>
		{:else}
			<ul class="list-none p-0 m-0">
				{#each items as e, i (keyOf(e))}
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
							{#if e.of}
								<p class="text-xs text-gray-500 dark:text-gray-400 m-0 break-words">
									{t('trash.documentOf', { title: e.of.title || t('trash.untitled') })}
								</p>
							{/if}
							{#if e.trashedParent}
								<p class="text-xs text-gray-700 dark:text-gray-300 m-0 break-words">
									{e.trashedParent.title
										? t('trash.inTrashed', { title: e.trashedParent.title })
										: t('trash.inTrashedUnknown')}
								</p>
							{/if}
						</div>
						<div class="flex gap-2 shrink-0">
							{#if !e.trashedParent}
								<Button size="xs" disabled={busy !== null} onclick={() => restore(e)}>
									{t('trash.restore')}
								</Button>
							{/if}
							{#if e.canPurge}
								<Button size="xs" color="light" disabled={busy !== null} onclick={() => purge(e)}>
									{t('trash.purge')}
								</Button>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			{#if more}
				<Button class="mt-3" size="sm" color="light" disabled={loadingMore} onclick={loadMore}>
					{t('trash.loadMore')}
				</Button>
			{/if}
		{/if}
	</Card>
</div>
