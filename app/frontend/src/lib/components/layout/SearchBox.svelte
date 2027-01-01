<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { t } from '#lib/i18n/index.js';
	import { apiGetAuth } from '#lib/api.js';
	import { documentHref } from '#lib/documents.js';
	import { MAX_SEARCH } from '#lib/filters.js';
	import type { SearchResults } from '#lib/types.js';
	import { CheckCircleOutline, FileLinesOutline, FolderOutline, SearchOutline } from 'flowbite-svelte-icons';

	interface SearchOption {
		id: string;
		href: string;
		label: string;
		kind: 'task' | 'project' | 'document' | 'all';
		/** What a document belongs to. */
		detail?: string;
	}

	const LISTBOX_ID = 'search-listbox';

	let container: HTMLDivElement | undefined = $state();
	let query = $state('');
	let results = $state<SearchResults | null>(null);
	let open = $state(false);
	let activeIndex = $state(-1);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let seq = 0; // answers to older keystrokes must not overwrite newer ones

	/** What the results answer: the text a "show all" link repeats. */
	let searched = $state('');
	/** The server searches from two characters on. */
	const MIN_LENGTH = 2;
	let tooShort = $state(false);

	const all = (id: string, path: string, label: string): SearchOption => ({
		id: `search-opt-all-${id}`,
		href: `${path}?search=${encodeURIComponent(searched)}`,
		label,
		kind: 'all'
	});

	const taskOptions = $derived<SearchOption[]>(
		(results?.tasks ?? []).map((t) => ({
			id: `search-opt-task-${t.id}`,
			href: `/tasks/${t.id}`,
			label: t.title ?? t.name ?? '',
			kind: 'task'
		}))
	);
	const projectOptions = $derived<SearchOption[]>(
		(results?.projects ?? []).map((p) => ({
			id: `search-opt-project-${p.id}`,
			href: `/projects/${p.id}`,
			label: p.name ?? p.title ?? '',
			kind: 'project'
		}))
	);
	const documentOptions = $derived<SearchOption[]>(
		(results?.documents ?? []).map((d) => ({
			id: `search-opt-document-${d.id}`,
			href: documentHref(d.node.type, d.node.id, d.id),
			label: d.title,
			kind: 'document',
			detail: t('layout.search.inItem', { title: d.node.title })
		}))
	);
	const allTasks = $derived(results?.moreTasks ? [all('tasks', '/tasks', t('layout.search.allTasks'))] : []);
	const allProjects = $derived(
		results?.moreProjects ? [all('projects', '/projects', t('layout.search.allProjects'))] : []
	);
	const groups = $derived([
		{ key: 'tasks', title: t('layout.search.tasks'), items: [...taskOptions, ...allTasks] },
		{ key: 'projects', title: t('layout.search.projects'), items: [...projectOptions, ...allProjects] },
		{
			key: 'documents',
			title: results?.moreDocuments
				? t('layout.search.firstDocuments', { count: documentOptions.length })
				: t('layout.search.documents'),
			items: documentOptions
		}
	]);
	const options = $derived(groups.flatMap((g) => g.items));
	const expanded = $derived(open && results !== null && options.length > 0);
	const nothing = $derived(open && results !== null && options.length === 0);
	const hint = $derived(
		open && tooShort
			? t('layout.search.tooShort', { min: MIN_LENGTH })
			: nothing
				? t('layout.search.nothing')
				: ''
	);
	const activeId = $derived(expanded && activeIndex >= 0 ? options[activeIndex]?.id : undefined);

	/** Closed for good: an answer still on its way does not open it again. */
	function close() {
		clearTimeout(timer);
		seq++;
		open = false;
		activeIndex = -1;
	}

	// Close when navigating (including picking a result).
	$effect(() => {
		void page.url.href;
		close();
	});

	onMount(() => () => clearTimeout(timer));

	function onInput(e: Event) {
		const q = (e.target as HTMLInputElement).value;
		query = q;
		clearTimeout(timer);
		seq++; // also invalidates a request that is already in flight
		const wanted = q.trim();
		tooShort = wanted.length > 0 && wanted.length < MIN_LENGTH;
		if (wanted.length < MIN_LENGTH) {
			results = null;
			close();
			open = tooShort;
			return;
		}
		const mySeq = ++seq;
		timer = setTimeout(async () => {
			try {
				const result = await apiGetAuth<SearchResults>(`/search?q=${encodeURIComponent(q)}`);
				if (mySeq !== seq) return; // a newer search superseded this one
				results = result;
				searched = wanted.slice(0, MAX_SEARCH);
				activeIndex = -1;
				open = true;
			} catch (_) {}
		}, 300);
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			if (options.length === 0) return;
			e.preventDefault();
			if (!open) {
				open = true;
				activeIndex = e.key === 'ArrowDown' ? 0 : options.length - 1;
				return;
			}
			const step = e.key === 'ArrowDown' ? 1 : -1;
			if (activeIndex < 0 && step < 0) activeIndex = 0; // from the field up: to the last one
			activeIndex = (activeIndex + step + options.length) % options.length;
		} else if (e.key === 'Enter') {
			const opt = expanded && activeIndex >= 0 ? options[activeIndex] : undefined;
			if (opt) {
				e.preventDefault();
				void goto(opt.href);
			}
		} else if (e.key === 'Escape') {
			close();
		}
	}

	$effect(() => {
		if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
	});
</script>

<!-- Outside click / Escape close the dropdown. -->
<svelte:window
	onclick={(e) => {
		if (container && !container.contains(e.target as Node)) close();
	}}
	onkeydown={(e) => {
		if (e.key === 'Escape') close();
	}}
/>

<div class="relative flex-1 max-w-sm" bind:this={container}>
	<div class="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
		<SearchOutline class="w-4 h-4 text-gray-500 dark:text-gray-400" />
	</div>
	<input
		type="search"
		role="combobox"
		aria-expanded={expanded}
		aria-controls={expanded ? LISTBOX_ID : undefined}
		aria-activedescendant={activeId}
		aria-autocomplete="list"
		aria-haspopup="listbox"
		autocomplete="off"
		class="w-full pl-9 pr-3 py-1.5 text-sm border border-gray-200 dark:border-gray-600 rounded-full bg-gray-50 dark:bg-gray-700 text-gray-900 dark:text-white outline-hidden focus:border-primary-500 dark:focus:border-primary-400"
		placeholder={t('layout.search.placeholder')}
		aria-label={t('layout.search.label')}
		value={query}
		oninput={onInput}
		onkeydown={onKeydown}
		onfocus={() => {
			if (results || tooShort) open = true;
		}}
	/>
	{#if expanded}
		<div
			id={LISTBOX_ID}
			role="listbox"
			aria-label={t('layout.search.results')}
			class="absolute top-full mt-1 left-0 right-0 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg z-[300] max-h-80 overflow-y-auto"
		>
			{#each groups as group (group.key)}
				{#if group.items.length > 0}
					<div
						role="presentation"
						class="px-3 py-1 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide"
					>
						{group.title}
					</div>
					{#each group.items as opt (opt.id)}
						<a
							id={opt.id}
							role="option"
							aria-selected={options[activeIndex]?.id === opt.id}
							href={opt.href}
							class="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 no-underline {options[
								activeIndex
							]?.id === opt.id
								? 'bg-gray-100 dark:bg-gray-700'
								: ''}"
							onclick={close}
						>
							{#if opt.kind === 'task'}
								<CheckCircleOutline class="w-4 h-4 shrink-0" />
							{:else if opt.kind === 'project'}
								<FolderOutline class="w-4 h-4 shrink-0" />
							{:else if opt.kind === 'document'}
								<FileLinesOutline class="w-4 h-4 shrink-0" />
							{/if}
							{#if opt.detail}
								<span class="min-w-0">
									<span class="block break-words">{opt.label}</span>
									<span class="block truncate text-xs text-gray-500 dark:text-gray-400">{opt.detail}</span>
								</span>
							{:else}
								{opt.label}
							{/if}
						</a>
					{/each}
				{/if}
			{/each}
		</div>
	{/if}
	<div role="status">
		{#if hint}
			<p
				class="absolute top-full mt-1 left-0 right-0 m-0 px-3 py-2 text-sm text-gray-600 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg z-[300]"
			>
				{hint}
			</p>
		{/if}
	</div>
</div>
