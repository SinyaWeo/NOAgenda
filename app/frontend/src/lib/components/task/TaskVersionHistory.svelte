<script lang="ts" generics="R">
	import { personName } from '#lib/activity.js';
	import { t, fmt } from '#lib/i18n/index.js';
	import { apiGetAuth, apiPostAuth } from '#lib/api.js';
	import { errMessage } from '#lib/errors.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { NodeRevision, NodeRevisionPage } from '#lib/types.js';
	import { Button } from 'flowbite-svelte';

	/**
	 * `version` changes whenever the node may have been saved (reload from the top). By default it
	 * shows the history of a task or project; ideas pass their own endpoints (and have no title).
	 */
	let {
		taskId,
		version,
		onRestored,
		listPath = `/node-revisions?nodeId=${taskId}`,
		restorePath = (rev) => `/node-revisions/${rev}/restore`,
		showTitle = true,
		canRestore = true,
		expandable = false
	}: {
		taskId: number;
		version?: string | number;
		/** Called with the answer; says what happened when "Version restored" is not all of it. */
		onRestored: (result: R) => Promise<string | void> | string | void;
		/** API path of the first page (a `before` parameter is appended for the next ones). */
		listPath?: string;
		restorePath?: (revisionId: number) => string;
		showTitle?: boolean;
		canRestore?: boolean;
		/** A long text can be shown whole. */
		expandable?: boolean;
	} = $props();

	const PREVIEW = 240;
	let items = $state<NodeRevision[]>([]);
	let next = $state<number | null>(null);
	let loaded = $state(false);
	let failed = $state(false);
	let busy = $state<number | null>(null);
	let loadingMore = $state(false);
	/** The version whose whole text is shown. */
	let whole = $state<number | null>(null);

	const url = (before?: number | null) =>
		before ? `${listPath}${listPath.includes('?') ? '&' : '?'}before=${before}` : listPath;

	$effect(() => {
		void version;
		let current = true;
		apiGetAuth<NodeRevisionPage>(url())
			.then((p) => {
				if (!current) return;
				items = p.items;
				next = p.next;
				failed = false;
				loaded = true;
			})
			.catch(() => {
				if (current) failed = true;
			});
		return () => {
			current = false;
		};
	});

	async function more() {
		if (next == null || loadingMore) return;
		loadingMore = true;
		const from = items;
		try {
			const p = await apiGetAuth<NodeRevisionPage>(url(next));
			if (items !== from) return; // loaded again from the top meanwhile
			items = [...items, ...p.items];
			next = p.next;
			failed = false;
		} catch (_) {
			failed = true;
		} finally {
			loadingMore = false;
		}
	}

	async function restore(r: NodeRevision) {
		busy = r.id;
		try {
			const said = await onRestored(await apiPostAuth<R>(restorePath(r.id), {}));
			showToast(said || t('tasks.history.restored'), 'success');
		} catch (e) {
			showToast(errMessage(e, t('tasks.history.restoreFailed')), 'error');
		} finally {
			busy = null;
		}
	}

	const textOf = (r: NodeRevision) => r.content ?? r.description ?? '';
	const preview = (r: NodeRevision) => {
		const text = textOf(r);
		return text.length > PREVIEW && whole !== r.id ? text.slice(0, PREVIEW) + '…' : text;
	};
</script>

{#if failed && !items.length}
	<p class="text-sm text-red-700 dark:text-red-400 m-0">{t('tasks.history.loadFailed')}</p>
{:else if loaded && !items.length}
	<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('tasks.history.empty')}</p>
{:else if items.length}
	<ul class="list-none p-0 m-0">
		{#each items as r, i (r.id)}
			<li class="py-2 {i < items.length - 1 ? 'border-b border-gray-100 dark:border-gray-700' : ''}">
				<div class="flex items-start justify-between gap-3">
					<div class="min-w-0">
						{#if showTitle}
							<p class="text-sm font-medium text-gray-800 dark:text-gray-200 m-0">
								{r.title ?? t('activity.untitled')}
							</p>
						{/if}
						{#if textOf(r)}
							<p
								class="{showTitle
									? 'text-xs text-gray-500 dark:text-gray-400'
									: 'text-sm text-gray-800 dark:text-gray-200'} m-0 whitespace-pre-wrap break-words"
							>
								{preview(r)}
							</p>
							{#if expandable && textOf(r).length > PREVIEW}
								<button
									type="button"
									class="min-h-6 bg-transparent border-0 p-0 text-xs text-primary-700 dark:text-primary-400 underline cursor-pointer"
									aria-expanded={whole === r.id}
									onclick={() => (whole = whole === r.id ? null : r.id)}
								>
									{t(whole === r.id ? 'tasks.history.showLess' : 'tasks.history.showWhole')}
								</button>
							{/if}
						{/if}
						<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
							{fmt.dateTime(r.createdAt)} · {personName(r.actor, t)}
						</p>
					</div>
					{#if i > 0 && canRestore}
						<Button size="xs" color="light" disabled={busy !== null} onclick={() => restore(r)}>
							{t('tasks.history.restore')}
						</Button>
					{:else if i === 0}
						<span class="text-xs text-gray-500 dark:text-gray-400 shrink-0">
							{t('tasks.history.current')}
						</span>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
	{#if failed}<p class="text-sm text-red-700 dark:text-red-400 m-0 mt-2">
			{t('tasks.history.loadFailed')}
		</p>{/if}
	{#if next != null}
		<div class="mt-3">
			<Button size="xs" color="light" disabled={loadingMore} onclick={more}>{t('activity.loadMore')}</Button>
		</div>
	{/if}
{/if}
