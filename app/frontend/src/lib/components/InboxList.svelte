<script lang="ts">
	import ChecklistCount from '#lib/components/task/ChecklistCount.svelte';
	import ProjectPickerMenu from '#lib/components/ProjectPickerMenu.svelte';
	import { onMount } from 'svelte';
	import { Dropdown, DropdownItem } from 'flowbite-svelte';
	import { DotsHorizontalOutline, FolderArrowRightOutline, InboxOutline } from 'flowbite-svelte-icons';
	import { apiGetAuth, apiPostAuth, apiPutAuth } from '#lib/api.js';
	import { errMessage } from '#lib/errors.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { formatTaskDate } from '#lib/dates.js';
	import { inboxUndo, inboxWrite, type InboxAction, type InboxItem, type InboxWrite } from '#lib/inbox.js';
	import type { Idea, IdeaTarget } from '#lib/types-misc.js';
	import type { Project, Task } from '#lib/types.js';

	/**
	 * The user's Inbox: tasks and ideas captured without a project and not sorted yet, newest first.
	 * Each row can be moved into a project, kept outside any project (a task stays in the user's tasks, an idea
	 * in Ideas) or marked done; an idea can also become a task or a project. Every action names where the item
	 * went and, where possible, offers Undo.
	 */
	let {
		projects,
		limit,
		count = $bindable(0),
		onchanged
	}: {
		projects: Project[];
		/** Show at most this many rows (the dashboard preview); all when omitted. */
		limit?: number;
		/** How many items are in the Inbox (all of them, not only the rows shown); for the dashboard stat. */
		count?: number;
		/** Called after a row was sorted or converted, so the page can refresh what it shows. */
		onchanged?: () => void;
	} = $props();

	let items = $state<InboxItem[]>([]);
	let loaded = $state(false);
	let error = $state('');
	/** The row whose menu (`move-…` or `more-…`) is open, so a menu closes once its action ran. */
	let openMenu = $state<string | null>(null);

	const shown = $derived(limit ? items.slice(0, limit) : items);

	const ideaTargets: IdeaTarget[] = ['task', 'project'];
	const key = (item: InboxItem) => `${item.kind}-${item.id}`;

	onMount(() => void reload());

	export async function reload() {
		try {
			const [tasks, ideas] = await Promise.all([
				apiGetAuth<Task[]>('/tasks?inbox=true&excludeDone=true'),
				apiGetAuth<Idea[]>('/ideas?inbox=true')
			]);
			items = [
				...tasks.map((task): InboxItem => ({
					kind: 'task',
					id: task.id,
					text: task.title ?? '',
					createdAt: task.createdAt,
					task
				})),
				...ideas.map((i): InboxItem => ({ kind: 'idea', id: i.id, text: i.text, createdAt: i.createdAt }))
			].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
			count = items.length;
			error = '';
		} catch (e) {
			error = errMessage(e, t('inbox.loadFailed'));
		} finally {
			loaded = true;
		}
	}

	async function put(writes: InboxWrite[]) {
		for (const { path, body } of writes) await apiPutAuth(path, body);
	}

	/** Sort the row out of the Inbox, then say where it went and offer Undo when it can be undone. */
	async function sort(item: InboxItem, action: InboxAction, message: string) {
		openMenu = null;
		const undo = inboxUndo(item, action);
		try {
			await put([inboxWrite(item, action)]);
			items = items.filter((i) => key(i) !== key(item));
			count = items.length;
			showToast(
				message,
				'success',
				undefined,
				undo ? { label: t('common.undo'), run: () => restore(undo) } : undefined
			);
			onchanged?.();
		} catch (e) {
			showToast(errMessage(e, t('inbox.saveFailed')), 'error');
		}
	}

	async function restore(writes: InboxWrite[]) {
		try {
			await put(writes);
			showToast(t('inbox.undone'));
		} catch (e) {
			showToast(errMessage(e, t('inbox.saveFailed')), 'error');
		}
		await reload();
		onchanged?.();
	}

	const moveTo = (item: InboxItem, p: Project) =>
		sort(item, { type: 'move', projectId: p.id }, t('inbox.moved', { project: p.name ?? '' }));
	const keep = (item: InboxItem) =>
		sort(item, { type: 'keep' }, t(item.kind === 'task' ? 'inbox.keptTask' : 'inbox.keptIdea'));
	const complete = (item: InboxItem) => sort(item, { type: 'done' }, t('inbox.markedDone'));

	async function convert(item: InboxItem, to: IdeaTarget) {
		openMenu = null;
		try {
			await apiPostAuth(`/ideas/${item.id}/convert`, { to });
			showToast(t(`ideas.converted.${to}`));
			// A converted idea becomes an Inbox task when it was in the Inbox, so reload instead of dropping the row.
			await reload();
			onchanged?.();
		} catch (e) {
			showToast(errMessage(e, t('ideas.convertFailed')), 'error');
		}
	}

	/** Bind a menu's `isOpen` to `openMenu`. */
	const menuOpen = (id: string) => ({
		get: () => openMenu === id,
		set: (open: boolean) => {
			if (open) openMenu = id;
			else if (openMenu === id) openMenu = null;
		}
	});
</script>

{#snippet menuItem(label: string, hint: string, run: () => void)}
	<DropdownItem onclick={run}>
		<span class="block text-sm">{label}</span>
		<span class="block text-xs text-gray-500 dark:text-gray-400">{hint}</span>
	</DropdownItem>
{/snippet}

{#if error}
	<p class="text-sm text-red-600 dark:text-red-400 m-0">{error}</p>
{:else if loaded && items.length === 0}
	<div class="text-center py-6 text-gray-500 dark:text-gray-400">
		<InboxOutline class="w-8 h-8 mx-auto mb-2" />
		<p class="text-sm m-0">{t('inbox.empty')}</p>
	</div>
{/if}
<ul class="list-none p-0 m-0">
	{#each shown as item (key(item))}
		{@const k = key(item)}
		{@const move = menuOpen(`move-${k}`)}
		{@const more = menuOpen(`more-${k}`)}
		<li class="flex items-start gap-2 py-2 border-b border-gray-100 dark:border-gray-700 last:border-0">
			<span
				class="shrink-0 w-10 pt-0.5 text-xs font-medium {item.kind === 'task' ? 'tone-blue' : 'tone-yellow'}"
			>
				{t(`inbox.kind.${item.kind}`)}
			</span>
			<div class="flex-1 min-w-0">
				{#if item.kind === 'task'}
					<a
						href="/tasks/{item.id}"
						class="text-sm text-gray-800 dark:text-gray-200 hover:underline break-words"
					>
						{item.text}
					</a>
					<ChecklistCount task={item.task} class="ml-1" />
					{#if item.task.dueDate}
						<span class="text-xs text-gray-500 dark:text-gray-400 ml-2">
							{formatTaskDate(item.task.dueDate, item.task.dueHasTime)}
						</span>
					{/if}
				{:else}
					<p
						class="text-sm text-gray-800 dark:text-gray-200 whitespace-pre-wrap break-words line-clamp-3 m-0"
					>
						{item.text}
					</p>
				{/if}
			</div>
			<button
				type="button"
				id="inbox-move-{k}"
				class="shrink-0 inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-primary-700 hover:bg-gray-100 dark:text-primary-400 dark:hover:bg-gray-700"
				title={t('inbox.moveHint')}
				aria-label={t('inbox.moveTo')}
			>
				<FolderArrowRightOutline class="w-4 h-4" />
				<span class="hidden sm:inline">{t('inbox.moveTo')}</span>
			</button>
			<ProjectPickerMenu
				{projects}
				triggeredBy="#inbox-move-{k}"
				bind:isOpen={move.get, move.set}
				onpick={(p) => moveTo(item, p)}
			/>
			<button
				type="button"
				id="inbox-more-{k}"
				class="shrink-0 rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-white"
				title={t('inbox.more')}
				aria-label={t('inbox.more')}
			>
				<DotsHorizontalOutline class="w-4 h-4" />
			</button>
			<Dropdown
				triggeredBy="#inbox-more-{k}"
				bind:isOpen={more.get, more.set}
				placement="bottom-end"
				class="w-72"
			>
				{#if item.kind === 'task'}
					{@render menuItem(t('inbox.keepTask'), t('inbox.keepTaskHint'), () => keep(item))}
					{@render menuItem(t('inbox.complete'), t('inbox.doneHint'), () => complete(item))}
					<DropdownItem href="/tasks/{item.id}">{t('inbox.open')}</DropdownItem>
				{:else}
					{#each ideaTargets as to (to)}
						{@render menuItem(t(`ideas.convertTo.${to}`), t(`inbox.convertHint.${to}`), () =>
							convert(item, to)
						)}
					{/each}
					{@render menuItem(t('inbox.keepIdea'), t('inbox.keepIdeaHint'), () => keep(item))}
					{@render menuItem(t('inbox.complete'), t('inbox.doneHint'), () => complete(item))}
				{/if}
			</Dropdown>
		</li>
	{/each}
</ul>
{#if limit && items.length > limit}
	<a href="/inbox" class="inline-block mt-2 text-sm text-primary-600 dark:text-primary-400 hover:underline">
		{t('inbox.showAll', { count: items.length })}
	</a>
{/if}
