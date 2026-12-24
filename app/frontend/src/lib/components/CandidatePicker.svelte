<script lang="ts">
	import { onDestroy } from 'svelte';
	import { t } from '#lib/i18n/index.js';
	import type { RelationCandidateGroup } from '#lib/types-task.js';

	/**
	 * A search field that offers what `search` finds, in groups: nothing is loaded before the field is used, and never
	 * more than a short list. An empty field offers what `search('')` gives (e.g. recent items).
	 */
	let {
		label,
		search,
		exclude,
		selected = $bindable<number | null>(null)
	}: {
		label: string;
		search: (query: string) => Promise<RelationCandidateGroup[]>;
		/** Items not to offer. */
		exclude: ReadonlySet<number>;
		/** The id picked from the list; null while the text is only a search. */
		selected?: number | null;
	} = $props();

	const id = $props.id();
	const DEBOUNCE_MS = 300;

	let query = $state('');
	let found = $state<RelationCandidateGroup[]>([]);
	let status = $state<'idle' | 'searching' | 'done' | 'failed'>('idle');
	let open = $state(false);
	let active = $state(-1);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let seq = 0; // answers to older keystrokes must not overwrite newer ones

	const groups = $derived(
		found
			.map((g) => ({ ...g, options: g.options.filter((o) => !exclude.has(o.id)) }))
			.filter((g) => g.options.length)
	);
	const options = $derived(groups.flatMap((g) => g.options));
	const showList = $derived(open && status === 'done' && options.length > 0);
	const activeOption = $derived(showList ? options[active] : undefined);

	onDestroy(() => {
		clearTimeout(timer);
		seq++;
	});

	async function run(q: string) {
		const mine = ++seq;
		status = 'searching';
		try {
			const result = await search(q);
			if (mine !== seq) return;
			found = result;
			active = q ? 0 : -1;
			status = 'done';
		} catch {
			if (mine === seq) status = 'failed';
		}
	}

	function oninput() {
		selected = null;
		open = true;
		status = 'searching';
		seq++;
		clearTimeout(timer);
		timer = setTimeout(() => void run(query.trim()), DEBOUNCE_MS);
	}

	function onfocus() {
		if (selected !== null) return;
		open = true;
		if (status === 'idle' || status === 'failed') void run(query.trim());
	}

	function pick(o: { id: number; label: string }) {
		clearTimeout(timer);
		seq++;
		selected = o.id;
		query = o.label.trim();
		open = false;
		status = 'idle';
	}

	/** Called by the parent after it used the selection. */
	export function reset() {
		clearTimeout(timer);
		seq++;
		query = '';
		found = [];
		selected = null;
		status = 'idle';
		open = false;
		active = -1;
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			if (!options.length) return;
			e.preventDefault();
			open = true;
			const step = e.key === 'ArrowDown' ? 1 : -1;
			active =
				active < 0 && step < 0 ? options.length - 1 : (active + step + options.length) % options.length;
		} else if (e.key === 'Enter') {
			if (!activeOption) return;
			e.preventDefault();
			pick(activeOption);
		} else if (e.key === 'Escape') {
			open = false;
		}
	}

	function onfocusout(e: FocusEvent) {
		const next = e.relatedTarget as Node | null;
		if (!next || !(e.currentTarget as HTMLElement).contains(next)) open = false;
	}

	$effect(() => {
		if (activeOption)
			document.getElementById(`${id}-${activeOption.id}`)?.scrollIntoView({ block: 'nearest' });
	});
</script>

<div class="relative flex-1 min-w-48" {onfocusout}>
	<input
		type="text"
		role="combobox"
		autocomplete="off"
		aria-autocomplete="list"
		aria-expanded={showList}
		aria-controls="{id}-list"
		aria-activedescendant={activeOption ? `${id}-${activeOption.id}` : undefined}
		aria-label={label}
		placeholder={label}
		bind:value={query}
		{oninput}
		{onkeydown}
		{onfocus}
		class="block w-full rounded-lg border border-gray-300 bg-gray-50 p-2 text-sm text-gray-900 focus:border-primary-500 focus:ring-primary-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
	/>
	<div
		id="{id}-list"
		role="listbox"
		aria-label={label}
		class="absolute z-20 mt-1 w-full max-h-60 overflow-auto rounded-lg border border-gray-200 bg-white shadow-lg dark:border-gray-600 dark:bg-gray-800"
		hidden={!showList}
	>
		{#each groups as group (group.key)}
			{#if group.label != null}
				<div
					role="presentation"
					class="px-3 py-1 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide"
				>
					{group.label}
				</div>
			{/if}
			{#each group.options as o (o.id)}
				<!-- The field keeps the focus: keys are handled there (aria-activedescendant). -->
				<div
					id="{id}-{o.id}"
					role="option"
					tabindex="-1"
					aria-selected={activeOption?.id === o.id}
					class="px-3 py-2 cursor-pointer text-sm whitespace-pre-wrap text-gray-900 dark:text-white {activeOption?.id ===
					o.id
						? 'bg-primary-50 dark:bg-gray-700'
						: 'hover:bg-gray-50 dark:hover:bg-gray-700'}"
					onmousedown={(e) => {
						e.preventDefault();
						pick(o);
					}}
				>
					{o.label}
				</div>
			{/each}
		{/each}
	</div>
	<p class="text-xs text-gray-500 dark:text-gray-400 m-0 {open && !showList ? 'mt-1' : ''}" role="status">
		{#if open && status === 'searching'}
			{t('common.picker.searching')}
		{:else if open && status === 'failed'}
			{t('common.picker.failed')}
		{:else if open && status === 'done' && !options.length}
			{t('common.picker.noMatches')}
		{/if}
	</p>
</div>
