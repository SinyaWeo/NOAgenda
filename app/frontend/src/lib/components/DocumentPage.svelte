<script lang="ts">
	import { tick } from 'svelte';
	import { Alert, Button, Card, Input, Label, Textarea } from 'flowbite-svelte';
	import {
		CodeOutline,
		TextSizeOutline,
		LetterBoldOutline,
		LetterItalicOutline,
		LinkOutline,
		ListOutline,
		ClipboardCheckOutline
	} from 'flowbite-svelte-icons';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { personName } from '#lib/activity.js';
	import { apiDeleteAuth, apiGetAuth, apiPutAuth, saveFile } from '#lib/api.js';
	import Markdown from '#lib/components/Markdown.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import TaskVersionHistory from '#lib/components/task/TaskVersionHistory.svelte';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import {
		FORMATS,
		MAX_DOCUMENT,
		MAX_DOCUMENT_TITLE,
		applyFormat,
		documentsHref,
		documentsPath,
		fileNameOf,
		type Format
	} from '#lib/documents.js';
	import { errMessage } from '#lib/errors.js';
	import { fmt, t } from '#lib/i18n/index.js';
	import { askBeforeLeaving } from '#lib/leave-guard.svelte.js';
	import { loadOnParamChange } from '#lib/param-loader.svelte.js';
	import { saveText } from '#lib/textConflict.svelte.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { DocumentDetail, DocumentView, ItemType } from '#lib/types-misc.js';

	/** One document: read, write, its versions, download and the trash. Its route gives the kind of item. */
	let { type }: { type: ItemType } = $props();

	const itemId = $derived(page.params.id ?? '');
	const path = $derived(`${documentsPath(type, itemId)}/${page.params.docId}`);

	let doc = $state<DocumentDetail | null>(null);
	let editing = $state(false);
	let title = $state('');
	let content = $state('');
	/** What the editing started from, or what was seen of somebody else's change since. */
	let base = $state({ title: '', content: '', version: 0 });
	let preview = $state(false);
	let saving = $state(false);
	let showHistory = $state(false);
	let area = $state<HTMLTextAreaElement>();

	const changed = $derived(editing && (title !== base.title || content !== base.content));
	const tooLong = $derived(content.length > MAX_DOCUMENT);
	const problem = $derived(
		!title.trim()
			? t('documents.titleMissing')
			: tooLong
				? t('documents.tooLong', { count: fmt.number(content.length), max: fmt.number(MAX_DOCUMENT) })
				: ''
	);

	askBeforeLeaving(() => (changed ? t('documents.leave') : null));

	const pageLoad = loadOnParamChange(
		() => path,
		async (from, isStale) => {
			const found = await apiGetAuth<DocumentDetail>(from);
			if (isStale()) return;
			doc = found;
			if (found.canWrite && page.url.searchParams.has('edit')) startEdit();
		}
	);

	function startEdit() {
		if (!doc) return;
		base = { title: doc.title, content: doc.content, version: doc.version };
		title = doc.title;
		content = doc.content;
		preview = false;
		editing = true;
	}

	/** Back to reading; a link that opened the editor no longer does after a reload. */
	async function endEdit() {
		editing = false;
		if (page.url.searchParams.has('edit')) await goto(page.url.pathname, { replace: true, reset: false });
	}

	/** What was written is thrown away only after a question. */
	async function cancel() {
		if (saving) return;
		const question = t('common.discard.question');
		if (changed && !(await confirmDialog(question, { confirmLabel: t('common.discard.confirm') }))) return;
		await endEdit();
	}

	async function save(e?: SubmitEvent) {
		e?.preventDefault();
		if (saving || problem || !doc) return;
		if (!changed) return endEdit();
		const at = path;
		const mine = { title: title.trim(), content };
		const renamed = mine.title !== base.title ? { title: mine.title } : {};
		saving = true;
		try {
			let now: DocumentView | undefined;
			if (mine.content === base.content) {
				now = await apiPutAuth<DocumentView>(at, renamed);
			} else {
				const saved = await saveText(mine.content, base.content, async (_, version) => {
					now = await apiPutAuth<DocumentView>(at, {
						...renamed,
						content: mine.content,
						versionWas: version ?? base.version
					});
				});
				if (at !== path) return;
				if (!saved.done) {
					base = { ...base, content: saved.seen, version: saved.version ?? base.version };
					return;
				}
				// The other person's text stays; a new title is a change of its own.
				if (saved.theirs !== undefined)
					now =
						'title' in renamed
							? await apiPutAuth<DocumentView>(at, renamed)
							: await apiGetAuth<DocumentView>(at);
			}
			if (at !== path || !now || !doc) return;
			doc = { ...doc, ...now };
			showToast(t('documents.saved'), 'success');
			await endEdit();
		} catch (err: unknown) {
			showToast(errMessage(err), 'error'); // the text stays in the editor
		} finally {
			saving = false;
		}
	}

	async function format(kind: Format) {
		if (!area) return;
		const made = applyFormat(content, area.selectionStart, area.selectionEnd, kind);
		content = made.text;
		await tick();
		area.focus();
		area.setSelectionRange(made.start, made.end);
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			void save();
		} else if (e.key === 'Escape') {
			e.preventDefault(); // or the same key press would close the question again
			void cancel();
		}
	}

	function download() {
		if (doc)
			saveFile(new Blob([doc.content], { type: 'text/markdown;charset=utf-8' }), fileNameOf(doc.title));
	}

	async function remove() {
		if (!doc) return;
		const question = t('documents.confirmDelete', { title: doc.title });
		if (!(await confirmDialog(question, { confirmLabel: t('common.moveToTrash') }))) return;
		try {
			await apiDeleteAuth(path);
			showToast(t('documents.deleted'), 'success');
			await goto(documentsHref(type, itemId));
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}

	const ICONS = {
		heading: TextSizeOutline,
		bold: LetterBoldOutline,
		italic: LetterItalicOutline,
		list: ListOutline,
		checklist: ClipboardCheckOutline,
		link: LinkOutline,
		code: CodeOutline
	} satisfies Record<Format, unknown>;
	/** The name of the item, short enough for the link back. */
	const itemTitle = $derived.by(() => {
		const name = doc?.item.title ?? '';
		return name.length > 40 ? `${name.slice(0, 40).trimEnd()}…` : name || t('common.back');
	});
</script>

{#if pageLoad.loading}
	<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
{:else if pageLoad.error}
	<Alert color="red">{pageLoad.error}</Alert>
{:else if doc}
	{const current = $derived(doc)}
	<div class="max-w-4xl">
		<PageHeader title={current.title} back={{ href: documentsHref(type, itemId), label: itemTitle }}>
			{#snippet actions()}
				{#if !editing}
					<Button color="light" size="sm" onclick={download}>{t('documents.download')}</Button>
					<Button
						color="light"
						size="sm"
						aria-expanded={showHistory}
						onclick={() => (showHistory = !showHistory)}
					>
						{t('documents.history')}
					</Button>
					{#if current.canWrite}
						<Button color="red" outline size="sm" onclick={remove}>{t('common.moveToTrash')}</Button>
						<Button size="sm" onclick={startEdit}>{t('documents.edit')}</Button>
					{/if}
				{/if}
			{/snippet}
		</PageHeader>

		{#if editing}
			<form onsubmit={save} class="flex flex-col gap-3" data-testid="document-form">
				<div>
					<Label for="document-title" class="mb-1">{t('common.field.title')}</Label>
					<Input
						id="document-title"
						bind:value={title}
						maxlength={MAX_DOCUMENT_TITLE}
						readonly={saving}
						{onkeydown}
					/>
				</div>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<div role="group" aria-label={t('documents.mode.label')} class="flex gap-1">
						<Button
							size="xs"
							color={preview ? 'light' : 'primary'}
							aria-pressed={!preview}
							onclick={() => (preview = false)}
						>
							{t('documents.mode.write')}
						</Button>
						<Button
							size="xs"
							color={preview ? 'primary' : 'light'}
							aria-pressed={preview}
							onclick={() => (preview = true)}
						>
							{t('documents.mode.preview')}
						</Button>
					</div>
					{#if !preview}
						<div role="group" aria-label={t('documents.format.label')} class="flex flex-wrap gap-1">
							{#each FORMATS as kind (kind)}
								{const Icon = $derived(ICONS[kind])}
								<button
									type="button"
									class="rounded p-1.5 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
									aria-label={t(`documents.format.${kind}`)}
									title={t(`documents.format.${kind}`)}
									onclick={() => format(kind)}
								>
									<Icon class="w-4 h-4" />
								</button>
							{/each}
						</div>
					{/if}
				</div>
				{#if preview}
					<Card class="max-w-none min-h-64 p-4" data-testid="document-preview">
						{#if content.trim()}
							<Markdown text={content} />
						{:else}
							<p class="text-gray-500 dark:text-gray-400 m-0">{t('documents.noContent')}</p>
						{/if}
					</Card>
				{:else}
					<div>
						<Label for="document-text" class="sr-only">{t('documents.field.text')}</Label>
						<Textarea
							id="document-text"
							bind:elementRef={area}
							bind:value={content}
							class="w-full min-h-[50vh] font-mono text-sm"
							rows={20}
							readonly={saving}
							aria-describedby="document-length"
							{onkeydown}
						/>
					</div>
				{/if}
				<p
					id="document-length"
					class="text-xs m-0 {problem
						? 'text-red-700 dark:text-red-400'
						: 'text-gray-500 dark:text-gray-400'}"
				>
					{problem ||
						t('documents.length', { count: fmt.number(content.length), max: fmt.number(MAX_DOCUMENT) })}
				</p>
				<div class="flex gap-2">
					<Button type="submit" disabled={saving || !!problem}>
						{saving ? t('common.saving') : t('common.save')}
					</Button>
					<Button type="button" color="light" disabled={saving} onclick={cancel}>{t('common.cancel')}</Button>
				</div>
			</form>
		{:else}
			{#if !current.canWrite}
				<Alert color="blue" class="mb-4" data-testid="read-only-notice">{t('documents.readOnly')}</Alert>
			{/if}
			{#if showHistory}
				<Card class="max-w-none mb-4 p-4">
					<h2 class="text-base font-semibold text-gray-900 dark:text-white mt-0 mb-2">
						{t('documents.history')}
					</h2>
					<TaskVersionHistory
						taskId={current.id}
						version={current.version}
						listPath="{path}/history"
						restorePath={(rev) => `${path}/history/${rev}/restore`}
						canRestore={current.canWrite}
						expandable
						onRestored={(now: DocumentView) => {
							if (doc) doc = { ...doc, ...now };
						}}
					/>
				</Card>
			{/if}
			<Card class="max-w-none p-4 sm:p-6">
				{#if current.content.trim()}
					<Markdown text={current.content} />
				{:else}
					<p class="text-gray-500 dark:text-gray-400 m-0">{t('documents.noContent')}</p>
				{/if}
			</Card>
			<p class="text-xs text-gray-500 dark:text-gray-400 mt-2">
				{t('documents.changed', {
					when: fmt.dateTime(current.updatedAt),
					who: current.updatedBy ? personName(current.updatedBy, t) : t('common.deletedUser')
				})}
			</p>
		{/if}
	</div>
{/if}
