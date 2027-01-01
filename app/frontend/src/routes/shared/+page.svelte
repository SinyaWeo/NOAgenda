<script lang="ts">
	import PageTitle from '#lib/components/PageTitle.svelte';
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { Button, Card } from 'flowbite-svelte';
	import Markdown from '#lib/components/Markdown.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import LanguageSwitcher from '#lib/components/LanguageSwitcher.svelte';
	import { ApiError, apiPost } from '#lib/api.js';
	import { appName } from '#lib/appName.svelte.js';
	import { formatTaskDate, isOverdue } from '#lib/dates.js';
	import { fmt, t, type MessageKey } from '#lib/i18n/index.js';
	import { sharedTree, taskCounts, tokenFromHash, type SharedTreeNode } from '#lib/share-links.js';
	import type { SharedView } from '#lib/types-misc.js';

	/** No account here: dates are read in the visitor's own zone. */
	const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

	let view = $state<SharedView | null>(null);
	let loading = $state(true);
	/** `gone`: the server does not know the link (expired, revoked, mistyped). `error`: no answer to tell by. */
	let failed = $state<false | 'gone' | 'error'>(false);
	/** Only the latest request counts: another link may be pasted while one is loading. */
	let run = 0;

	/**
	 * The token is the URL fragment (`/shared#nos_...`): browsers never send it to the server, so it stays out
	 * of access logs. It goes to the API in a request body. No session here, so not `loadOnParamChange`
	 * (it sends visitors to sign in).
	 */
	async function load() {
		const mine = ++run;
		loading = true;
		failed = false;
		view = null;
		texts.clear();
		try {
			const answer = await apiPost<SharedView>('/shared', { token: tokenFromHash(window.location.hash) });
			if (mine === run) view = answer;
		} catch (e: unknown) {
			if (mine !== run) return;
			// 400: a text that cannot be a token at all.
			failed = e instanceof ApiError && (e.status === 404 || e.status === 400) ? 'gone' : 'error';
		} finally {
			if (mine === run) loading = false;
		}
	}

	/** Texts of the documents opened so far; null: on its way, false: no answer. */
	const texts = new SvelteMap<number, string | null | false>();
	async function openDocument(documentId: number) {
		if (typeof texts.get(documentId) === 'string' || texts.get(documentId) === null) return;
		const mine = run;
		texts.set(documentId, null);
		try {
			const token = tokenFromHash(window.location.hash);
			const { content } = await apiPost<{ content: string }>('/shared/document', { token, documentId });
			if (mine === run) texts.set(documentId, content);
		} catch {
			if (mine === run) texts.set(documentId, false);
		}
	}
	const documentsOf = (n: SharedTreeNode) => view?.documents.filter((d) => d.nodeId === n.id) ?? [];

	onMount(() => {
		void load();
		// Pasting another share link into this tab only changes the fragment: no navigation, so listen.
		const onHash = () => void load();
		window.addEventListener('hashchange', onHash);
		return () => window.removeEventListener('hashchange', onHash);
	});

	const root = $derived(view ? sharedTree(view) : null);
	const counts = $derived(root ? taskCounts(root) : { done: 0, total: 0 });

	const statusOf = (n: SharedTreeNode) => (isOverdue(n, timeZone) ? 'overdue' : (n.status ?? undefined));
</script>

<svelte:head>
	<meta name="robots" content="noindex, nofollow" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>
{#if root}<PageTitle title={root.title} />{/if}

{#snippet meta(n: SharedTreeNode)}
	{#if n.status}
		<span data-status={statusOf(n)}>{t(`common.status.${n.status}` as MessageKey)}</span>
	{/if}
	{#if n.priority}
		<span data-priority={n.priority}>
			{t('share.page.priority', { priority: t(`common.priority.${n.priority}` as MessageKey) })}
		</span>
	{/if}
	{#if n.startDate}
		<span>{t('share.page.start')}: {formatTaskDate(n.startDate, n.startHasTime)}</span>
	{/if}
	{#if n.dueDate}
		<span data-status={isOverdue(n, timeZone) ? 'overdue' : undefined}>
			{t('share.page.due')}: {formatTaskDate(n.dueDate, n.dueHasTime)}
		</span>
	{/if}
	{#if n.percentDone}
		<span>{fmt.number(n.percentDone)} %</span>
	{/if}
	{#if n.isArchived}
		<span class="tone-gray">{t('share.page.archived')}</span>
	{/if}
{/snippet}

{#snippet description(text: string)}
	<details class="mt-1">
		<summary class="cursor-pointer text-xs text-gray-500 dark:text-gray-400">
			{t('share.page.description')}
		</summary>
		<p class="whitespace-pre-wrap break-words text-sm text-gray-700 dark:text-gray-300 mt-1 mb-0">{text}</p>
	</details>
{/snippet}

{#snippet documents(n: SharedTreeNode)}
	{const own = $derived(documentsOf(n))}
	{#if own.length}
		<ul class="list-none p-0 m-0 mt-2" aria-label={t('share.page.documents')} data-testid="shared-documents">
			{#each own as d (d.id)}
				<li>
					<details
						class="mt-1"
						ontoggle={(e) => {
							if (e.currentTarget.open) void openDocument(d.id);
						}}
					>
						<summary
							class="cursor-pointer text-sm text-primary-700 dark:text-primary-400 break-words min-h-6"
						>
							{d.title}
						</summary>
						<div class="mt-2 mb-3 rounded-lg border border-gray-200 dark:border-gray-700 p-3 text-sm">
							{#if typeof texts.get(d.id) === 'string'}
								<Markdown text={texts.get(d.id) as string} />
							{:else if texts.get(d.id) === false}
								<p class="tone-red m-0">{t('share.page.documentFailed')}</p>
							{:else}
								<p class="text-gray-500 dark:text-gray-400 m-0">{t('common.loading')}</p>
							{/if}
						</div>
					</details>
				</li>
			{/each}
		</ul>
	{/if}
{/snippet}

{#snippet branch(nodes: SharedTreeNode[])}
	<ul class="list-none m-0 p-0 flex flex-col gap-2">
		{#each nodes as n (n.id)}
			<li class="min-w-0">
				<div
					class="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2 {n.type ===
					'project'
						? 'border-l-4 border-l-primary-500'
						: ''}"
				>
					<p
						class="m-0 font-medium break-words text-gray-900 dark:text-white {n.status === 'done'
							? 'line-through text-gray-500 dark:text-gray-400'
							: ''}"
					>
						{n.title}
					</p>
					<div class="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-500 dark:text-gray-400">
						{@render meta(n)}
					</div>
					{#if n.description}{@render description(n.description)}{/if}
					{@render documents(n)}
				</div>
				{#if n.children.length}
					<div class="pl-4 mt-2 border-l border-gray-200 dark:border-gray-700 ml-2">
						{@render branch(n.children)}
					</div>
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<main class="min-h-dvh bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100">
	<div class="max-w-3xl mx-auto px-4 py-6 sm:py-10">
		<header class="flex items-center gap-2 mb-6">
			<Logo size={28} />
			<span class="font-semibold text-gray-900 dark:text-white">{appName.current}</span>
			<span class="ml-auto text-xs font-medium tone-gray">{t('share.page.badge')}</span>
		</header>

		{#if loading}
			<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
		{:else if failed === 'error'}
			<Card class="max-w-none text-center" data-testid="shared-unavailable">
				<h1 class="m-0 text-base font-normal text-gray-600 dark:text-gray-300">
					{t('share.page.unavailable')}
				</h1>
				<div class="mt-4">
					<Button size="sm" onclick={() => void load()}>{t('common.tryAgain')}</Button>
				</div>
			</Card>
		{:else if failed || !root || !view}
			<Card class="max-w-none text-center" data-testid="shared-not-found">
				<h1 class="m-0 text-base font-normal text-gray-600 dark:text-gray-300">{t('share.page.notFound')}</h1>
			</Card>
		{:else}
			<Card class="max-w-none mb-4" data-testid="shared-root">
				<p class="m-0 text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
					{t(root.type === 'project' ? 'share.item.project' : 'share.item.task')}
				</p>
				<h1 class="text-2xl font-bold text-gray-900 dark:text-white m-0 break-words">{root.title}</h1>
				<div class="flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-gray-500 dark:text-gray-400 mt-1">
					{@render meta(root)}
					{#if counts.total}
						<span>{t('share.page.progress', { done: counts.done, total: counts.total })}</span>
					{/if}
				</div>
				{#if root.description}
					<p class="whitespace-pre-wrap break-words text-gray-700 dark:text-gray-300 mt-3 mb-0">
						{root.description}
					</p>
				{/if}
				{@render documents(root)}
			</Card>

			{#if view.truncated}
				<p class="text-sm tone-red mb-3">{t('share.page.truncated')}</p>
			{/if}

			{#if root.children.length}
				{@render branch(root.children)}
			{:else}
				<p class="text-gray-500 dark:text-gray-400">{t('share.page.empty')}</p>
			{/if}

			{#if view.expiresAt}
				<p class="text-xs text-gray-500 dark:text-gray-400 mt-6 mb-0">
					{t('share.page.expires', { date: fmt.dateTime(view.expiresAt) })}
				</p>
			{/if}
		{/if}

		<footer class="mt-8 text-center text-xs text-gray-500 dark:text-gray-400">
			<p class="m-0">{t('share.page.footer', { app: appName.current })}</p>
			<LanguageSwitcher />
		</footer>
	</div>
</main>
