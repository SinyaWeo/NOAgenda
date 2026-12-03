<script lang="ts">
	import ChecklistCount from '#lib/components/task/ChecklistCount.svelte';
	import { onMount } from 'svelte';
	import { Checkbox, Dropdown, DropdownItem } from 'flowbite-svelte';
	import { CheckOutline, FolderArrowRightOutline, ForwardOutline, InboxOutline } from 'flowbite-svelte-icons';
	import { apiGetAuth, apiPostAuth, apiPutAuth } from '#lib/api.js';
	import { errMessage } from '#lib/errors.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { formatTaskDate } from '#lib/dates.js';
	import type { Idea, IdeaTarget } from '#lib/types-misc.js';
	import type { Project, Task } from '#lib/types.js';

	/**
	 * The user's Inbox: tasks and ideas captured without a project and not sorted yet, newest first.
	 * Each row can be finished, moved into a project or marked as sorted (all take it out of the Inbox);
	 * an idea can also become a task or a project.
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

	type Item =
		| { kind: 'task'; id: number; text: string; createdAt: string; task: Task }
		| { kind: 'idea'; id: number; text: string; createdAt: string };

	let items = $state<Item[]>([]);
	let loaded = $state(false);
	let error = $state('');

	const shown = $derived(limit ? items.slice(0, limit) : items);

	const ideaTargets: IdeaTarget[] = ['task', 'project'];
	const key = (item: Item) => `${item.kind}-${item.id}`;

	onMount(() => void reload());

	export async function reload() {
		try {
			const [tasks, ideas] = await Promise.all([
				apiGetAuth<Task[]>('/tasks?inbox=true&excludeDone=true'),
				apiGetAuth<Idea[]>('/ideas?inbox=true')
			]);
			items = [
				...tasks.map((task): Item => ({
					kind: 'task',
					id: task.id,
					text: task.title ?? '',
					createdAt: task.createdAt,
					task
				})),
				...ideas.map((i): Item => ({ kind: 'idea', id: i.id, text: i.text, createdAt: i.createdAt }))
			].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
			count = items.length;
			error = '';
		} catch (e) {
			error = errMessage(e, t('inbox.loadFailed'));
		} finally {
			loaded = true;
		}
	}

	/** Save a change on the row; on success it has left the Inbox. */
	async function sort(item: Item, change: Record<string, unknown>, message?: string) {
		try {
			if (item.kind === 'task') await apiPutAuth(`/tasks/${item.id}`, change);
			else await apiPutAuth(`/ideas/${item.id}`, change);
			items = items.filter((i) => key(i) !== key(item));
			count = items.length;
			if (message) showToast(message);
			onchanged?.();
		} catch (e) {
			showToast(errMessage(e, t('inbox.saveFailed')), 'error');
		}
	}

	const complete = (item: Item) => sort(item, item.kind === 'task' ? { status: 'done' } : { done: true });
	const markSorted = (item: Item) => sort(item, { inbox: false }, t('inbox.sortedDone'));
	const moveTo = (item: Item, p: Project) =>
		sort(
			item,
			item.kind === 'task' ? { parentId: p.id } : { projectId: p.id },
			t('inbox.moved', { project: p.name ?? '' })
		);

	async function convert(item: Item, to: IdeaTarget) {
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

	const iconButton =
		'shrink-0 p-1 text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white';
</script>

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
		<li class="flex items-start gap-2 py-2 border-b border-gray-100 dark:border-gray-700 last:border-0">
			<Checkbox
				onchange={() => complete(item)}
				aria-label={t('inbox.complete')}
				title={t('inbox.complete')}
				class="shrink-0 mt-0.5"
			/>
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
				<span class="block text-xs text-gray-500 dark:text-gray-400">{t(`inbox.kind.${item.kind}`)}</span>
			</div>
			<button
				type="button"
				id="inbox-move-{key(item)}"
				class={iconButton}
				title={t('inbox.moveTo')}
				aria-label={t('inbox.moveTo')}
			>
				<FolderArrowRightOutline class="w-4 h-4" />
			</button>
			<Dropdown
				triggeredBy="#inbox-move-{key(item)}"
				placement="bottom-end"
				class="w-56 max-h-64 overflow-y-auto"
			>
				{#each projects as p (p.id)}
					<DropdownItem onclick={() => moveTo(item, p)}>{p.name}</DropdownItem>
				{:else}
					<DropdownItem disabled>{t('inbox.noProjects')}</DropdownItem>
				{/each}
			</Dropdown>
			{#if item.kind === 'idea'}
				<button
					type="button"
					id="inbox-convert-{key(item)}"
					class={iconButton}
					title={t('ideas.convert')}
					aria-label={t('ideas.convert')}
				>
					<ForwardOutline class="w-4 h-4" />
				</button>
				<Dropdown triggeredBy="#inbox-convert-{key(item)}" placement="bottom-end" class="w-48">
					{#each ideaTargets as to (to)}
						<DropdownItem onclick={() => convert(item, to)}>{t(`ideas.convertTo.${to}`)}</DropdownItem>
					{/each}
				</Dropdown>
			{/if}
			<button
				type="button"
				class={iconButton}
				title={t('inbox.sorted')}
				aria-label={t('inbox.sorted')}
				onclick={() => markSorted(item)}
			>
				<CheckOutline class="w-4 h-4" />
			</button>
		</li>
	{/each}
</ul>
{#if limit && items.length > limit}
	<a href="/inbox" class="inline-block mt-2 text-sm text-primary-600 dark:text-primary-400 hover:underline">
		{t('inbox.showAll', { count: items.length })}
	</a>
{/if}
