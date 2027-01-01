<script lang="ts">
	import { onMount } from 'svelte';
	import { Alert, Button, Card, Input } from 'flowbite-svelte';
	import { DotsHorizontalOutline, FileLinesOutline } from 'flowbite-svelte-icons';
	import { goto } from '$app/navigation';
	import { personName } from '#lib/activity.js';
	import { apiDeleteAuth, apiGetAuth, apiPatchAuth, apiPostAuth, saveFile } from '#lib/api.js';
	import Menu from '#lib/components/Menu.svelte';
	import MenuItem from '#lib/components/MenuItem.svelte';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import {
		MAX_DOCUMENTS,
		MAX_DOCUMENT_TITLE,
		documentHref,
		documentsPath,
		fileNameOf,
		readDocumentFile
	} from '#lib/documents.js';
	import { giveBack } from '#lib/draft.js';
	import { errMessage } from '#lib/errors.js';
	import { fmt, t } from '#lib/i18n/index.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { DocumentInfo, DocumentTrashEntry, DocumentView, ItemType } from '#lib/types-misc.js';

	/** The documents of one task, project or idea: open, add, import, put in order and bring back from the trash. */
	let {
		type,
		itemId,
		canWrite,
		oncount
	}: {
		type: ItemType;
		itemId: number;
		canWrite: boolean;
		/** Told how many there are whenever that may have changed. */
		oncount?: (count: number) => void;
	} = $props();

	const path = $derived(documentsPath(type, itemId));

	let docs = $state<DocumentInfo[]>([]);
	let loaded = $state(false);
	let error = $state('');
	let newTitle = $state('');
	/** Something is being added or imported. */
	let adding = $state(false);
	let trash = $state<DocumentTrashEntry[] | null>(null);
	let busy = $state<number | null>(null);
	/** Said to screen readers after a move. */
	let moved = $state('');
	let draggingId = $state<number | null>(null);
	/** Where a dragged row would land: the one it is over. */
	let overId = $state<number | null>(null);

	const full = $derived(docs.length >= MAX_DOCUMENTS);

	function show(list: DocumentInfo[]) {
		docs = list;
		oncount?.(list.length);
	}

	async function load() {
		try {
			show(await apiGetAuth<DocumentInfo[]>(path));
			error = '';
		} catch (e: unknown) {
			if (loaded) showToast(errMessage(e), 'error');
			else error = errMessage(e);
		} finally {
			loaded = true;
		}
	}
	onMount(load);

	const fail = (e: unknown) => showToast(errMessage(e), 'error');

	/** A new, empty document, opened for writing. */
	async function add(e: SubmitEvent) {
		e.preventDefault();
		const title = newTitle.trim();
		if (!title || adding) return;
		adding = true;
		newTitle = '';
		try {
			const made = await apiPostAuth<DocumentView>(path, { title });
			await goto(`${documentHref(type, itemId, made.id)}?edit=1`);
		} catch (err: unknown) {
			newTitle = giveBack(title, newTitle);
			fail(err);
		} finally {
			adding = false;
		}
	}

	async function importFiles(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = [...(input.files ?? [])];
		if (!files.length || adding) return;
		adding = true;
		let count = 0;
		try {
			for (const file of files) {
				try {
					await apiPostAuth(path, await readDocumentFile(file));
					count++;
				} catch (err: unknown) {
					fail(err);
				}
			}
			if (count) showToast(t('documents.import.done', { count }), 'success');
			await load();
		} finally {
			adding = false;
			input.value = '';
		}
	}

	/** Put a document right after another one (null: first). */
	async function move(id: number, afterId: number | null) {
		const was = docs;
		const doc = docs.find((d) => d.id === id);
		if (!doc || afterId === id) return;
		const rest = docs.filter((d) => d.id !== id);
		const at = afterId === null ? 0 : rest.findIndex((d) => d.id === afterId) + 1;
		if (docs.indexOf(doc) === at) return;
		docs = rest.toSpliced(at, 0, doc);
		try {
			show(await apiPatchAuth<DocumentInfo[]>(`${path}/${id}/order`, { afterId }));
			const place = docs.findIndex((d) => d.id === id) + 1;
			moved = t('documents.moved', { title: doc.title, place, count: docs.length });
		} catch (err: unknown) {
			docs = was;
			fail(err);
			await load(); // somebody else may have moved or deleted one
		}
	}
	const moveUp = (i: number) => move(docs[i].id, docs[i - 2]?.id ?? null);
	const moveDown = (i: number) => move(docs[i].id, docs[i + 1].id);

	/** A row dropped on another takes its place: below it on the way down, above it on the way up. */
	function drop(e: DragEvent, target: number) {
		e.preventDefault();
		const from = docs.findIndex((d) => d.id === draggingId);
		const to = docs.findIndex((d) => d.id === target);
		const id = draggingId;
		draggingId = overId = null;
		if (id === null || from < 0 || to < 0) return;
		void move(id, to > from ? target : (docs[to - 1]?.id ?? null));
	}

	async function download(doc: DocumentInfo) {
		try {
			const { title, content } = await apiGetAuth<DocumentView>(`${path}/${doc.id}`);
			saveFile(new Blob([content], { type: 'text/markdown;charset=utf-8' }), fileNameOf(title));
		} catch (err: unknown) {
			fail(err);
		}
	}

	async function remove(doc: DocumentInfo) {
		const question = t('documents.confirmDelete', { title: doc.title });
		if (!(await confirmDialog(question, { confirmLabel: t('common.moveToTrash') }))) return;
		await act(doc.id, () => apiDeleteAuth(`${path}/${doc.id}`), t('documents.deleted'));
	}

	async function toggleTrash() {
		if (trash) trash = null;
		else await loadTrash();
	}
	async function loadTrash() {
		try {
			trash = await apiGetAuth<DocumentTrashEntry[]>(`${path}/trash`);
		} catch (err: unknown) {
			fail(err);
		}
	}

	async function act(id: number, run: () => Promise<unknown>, done: string) {
		busy = id;
		try {
			await run();
			showToast(done, 'success');
			await Promise.all([load(), trash ? loadTrash() : undefined]);
		} catch (err: unknown) {
			fail(err);
		} finally {
			busy = null;
		}
	}
	const restore = (d: DocumentTrashEntry) =>
		act(d.id, () => apiPostAuth(`${path}/${d.id}/restore`, {}), t('documents.restored'));
	async function purge(d: DocumentTrashEntry) {
		if (!(await confirmDialog(t('trash.confirmPurge', { title: d.title })))) return;
		await act(d.id, () => apiDeleteAuth(`${path}/${d.id}/trash`), t('trash.purged'));
	}
</script>

<div data-testid="documents-panel">
	{#if type !== 'idea'}
		<p class="text-sm text-gray-500 dark:text-gray-400 mt-0 mb-3">{t('documents.hint')}</p>
	{/if}
	{#if error}
		<Alert color="red">{error}</Alert>
	{:else if !loaded}
		<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
	{:else}
		{#if docs.length}
			<Card class="max-w-none p-0 mb-3">
				<ul class="list-none p-0 m-0" data-testid="documents-list">
					{#each docs as doc, i (doc.id)}
						<li
							class={[
								'flex items-center gap-2 px-3 py-2',
								i < docs.length - 1 && 'border-b border-gray-100 dark:border-gray-700',
								draggingId === doc.id && 'opacity-50',
								overId === doc.id && draggingId !== doc.id && 'bg-gray-100 dark:bg-gray-700'
							]}
							data-document={doc.id}
							draggable={canWrite && docs.length > 1}
							ondragstart={(e) => {
								draggingId = doc.id;
								e.dataTransfer?.setData('text/plain', doc.title);
								if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
							}}
							ondragend={() => (draggingId = overId = null)}
							ondragover={(e) => {
								if (draggingId === null) return;
								e.preventDefault();
								overId = doc.id;
							}}
							ondrop={(e) => drop(e, doc.id)}
						>
							<FileLinesOutline
								class="w-4 h-4 shrink-0 text-gray-500 dark:text-gray-400"
								aria-hidden="true"
							/>
							<div class="min-w-0 flex-1">
								<a
									href={documentHref(type, itemId, doc.id)}
									draggable="false"
									class="block font-medium text-sm text-gray-900 dark:text-white hover:underline break-words"
								>
									{doc.title}
								</a>
								<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
									{t('documents.changed', {
										when: fmt.dateTime(doc.updatedAt),
										who: doc.updatedBy ? personName(doc.updatedBy, t) : t('common.deletedUser')
									})}
								</p>
							</div>
							<Menu
								id="document-more-{doc.id}"
								label={t('documents.more', { title: doc.title })}
								buttonClass="shrink-0 rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-white"
								class="w-48"
							>
								{#snippet button()}<DotsHorizontalOutline class="w-4 h-4" />{/snippet}
								{#if canWrite && i > 0}
									<MenuItem onclick={() => moveUp(i)}>{t('documents.moveUp')}</MenuItem>
								{/if}
								{#if canWrite && i < docs.length - 1}
									<MenuItem onclick={() => moveDown(i)}>{t('documents.moveDown')}</MenuItem>
								{/if}
								<MenuItem onclick={() => download(doc)}>{t('documents.download')}</MenuItem>
								{#if canWrite}
									<div class="menu-divider" role="separator"></div>
									<MenuItem onclick={() => remove(doc)} class="text-red-700 dark:text-red-400">
										{t('common.moveToTrash')}
									</MenuItem>
								{/if}
							</Menu>
						</li>
					{/each}
				</ul>
			</Card>
		{:else}
			<p class="text-sm text-gray-500 dark:text-gray-400 mt-0 mb-3">{t('documents.empty')}</p>
		{/if}
		<p class="sr-only" role="status">{moved}</p>

		{#if canWrite}
			{#if full}
				<p class="text-sm text-gray-500 dark:text-gray-400 m-0">
					{t('documents.full', { count: MAX_DOCUMENTS })}
				</p>
			{:else}
				<form onsubmit={add} class="flex flex-wrap items-center gap-2">
					<Input
						bind:value={newTitle}
						maxlength={MAX_DOCUMENT_TITLE}
						placeholder={t('documents.newTitle')}
						aria-label={t('documents.newTitle')}
						class="basis-48 flex-1"
					/>
					<Button type="submit" size="sm" disabled={adding || !newTitle.trim()}>
						{adding ? t('documents.adding') : t('documents.add')}
					</Button>
					<label
						class="inline-flex items-center min-h-6 cursor-pointer text-sm text-primary-700 dark:text-primary-400 underline hover:no-underline focus-within:outline-2"
					>
						{t('documents.import.button')}
						<input
							type="file"
							multiple
							accept=".md,.markdown,.txt,text/markdown,text/plain"
							class="sr-only"
							disabled={adding}
							onchange={importFiles}
						/>
					</label>
				</form>
			{/if}
			<button
				type="button"
				class="mt-3 min-h-6 bg-transparent border-0 p-0 text-sm text-gray-500 dark:text-gray-400 underline cursor-pointer"
				aria-expanded={trash !== null}
				onclick={toggleTrash}
			>
				{t('documents.showDeleted')}
			</button>
			{#if trash}
				{#if trash.length}
					<ul class="list-none p-0 m-0 mt-2" data-testid="documents-trash">
						{#each trash as d (d.id)}
							<li class="flex flex-wrap items-center justify-between gap-2 py-2">
								<div class="min-w-0">
									<p class="text-sm font-medium text-gray-900 dark:text-white m-0 break-words">{d.title}</p>
									<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
										{t('trash.purgeAt', { when: fmt.dateTime(d.purgeAt) })}
									</p>
								</div>
								<div class="flex gap-2 shrink-0">
									<Button size="xs" disabled={busy !== null} onclick={() => restore(d)}>
										{t('trash.restore')}
									</Button>
									{#if d.canPurge}
										<Button size="xs" color="light" disabled={busy !== null} onclick={() => purge(d)}>
											{t('trash.purge')}
										</Button>
									{/if}
								</div>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-sm text-gray-500 dark:text-gray-400 m-0 mt-2">{t('documents.noneDeleted')}</p>
				{/if}
			{/if}
		{/if}
	{/if}
</div>
