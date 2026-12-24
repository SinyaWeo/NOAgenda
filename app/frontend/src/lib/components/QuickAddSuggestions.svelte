<script lang="ts">
	import { tick } from 'svelte';
	import { t } from '#lib/i18n/index.js';
	import { labelTitle } from '#lib/labels.js';
	import {
		applySuggestion,
		labelSuggestions,
		nameToken,
		prioritySuggestions,
		projectSuggestions,
		tokenAtCaret,
		usedLabelIds
	} from '#lib/quick-add.js';
	import type { Label } from '#lib/types.js';

	/**
	 * The list under the quick-add field: "!" offers the priorities, "#" the labels, "+" the projects. The page passes the field
	 * and forwards its events: `sync()` after input/click/keyup/focus, `keydown(e)` first in its key handler,
	 * `close()` on blur, and spreads `aria()` on the field.
	 */
	let {
		id,
		text = $bindable(''),
		el,
		labels,
		projects
	}: {
		id: string;
		text?: string;
		el: HTMLInputElement | HTMLTextAreaElement | undefined;
		labels: Label[];
		projects: { id: number; name: string }[];
	} = $props();

	interface Option {
		key: string;
		insert: string;
		label: string;
		priority?: 1 | 2 | 3 | 4 | 5;
	}

	const priorityName = (p: number) => t(`common.priority.${p as 1 | 2 | 3 | 4 | 5}`);

	/** Caret position while the field is focused with nothing selected; null otherwise. */
	let caret = $state<number | null>(null);
	let activeKey = $state<string | null>(null);
	/** The token closed with Escape (by its start and sign); it stays closed while it is being typed. */
	let dismissed = $state<string | null>(null);

	const token = $derived(caret === null ? null : tokenAtCaret(text, caret));
	const tokenKey = $derived(token ? `${token.start}${token.trigger}` : null);
	const options = $derived.by<Option[]>(() => {
		if (!token) return [];
		if (token.trigger === '!')
			return prioritySuggestions(token.query, priorityName).map((p) => ({
				key: `p${p}`,
				insert: `!${p}`,
				label: priorityName(p),
				priority: p as 1 | 2 | 3 | 4 | 5
			}));
		if (token.trigger === '+')
			return projectSuggestions(projects, token.query).map((p) => ({
				key: `j${p.id}`,
				insert: nameToken('+', p.name),
				label: `+${p.name}`
			}));
		return labelSuggestions(labels, token.query, usedLabelIds(text, token, labels)).map((l) => ({
			key: `l${l.id}`,
			insert: nameToken('#', labelTitle(l)),
			label: `#${labelTitle(l)}`
		}));
	});
	const open = $derived(options.length > 0 && dismissed !== tokenKey);
	const activeIndex = $derived(
		Math.max(
			0,
			options.findIndex((o) => o.key === activeKey)
		)
	);
	const listId = $derived(`${id}-suggestions`);
	const optionId = (o: Option) => `${id}-opt-${o.key}`;
	const activeId = $derived(open && options[activeIndex] ? optionId(options[activeIndex]) : undefined);

	$effect(() => {
		if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
	});

	export function sync() {
		if (!el || document.activeElement !== el || el.selectionStart !== el.selectionEnd) caret = null;
		else caret = el.selectionStart;
		// Leaving the token (e.g. a space after it) forgets the Escape, so the next "#" opens the list again.
		if (caret === null || !tokenAtCaret(text, caret)) dismissed = null;
	}

	export function close() {
		caret = null;
	}

	/** For the text area: it may not take the `combobox` role, so the open list shows only in `aria-controls`. */
	export function aria(): {
		'aria-autocomplete': 'list';
		'aria-controls': string | undefined;
		'aria-activedescendant': string | undefined;
	} {
		return {
			'aria-autocomplete': 'list',
			'aria-controls': open ? listId : undefined,
			'aria-activedescendant': activeId
		};
	}

	async function pick(o: Option) {
		if (!token) return;
		const next = applySuggestion(text, token, o.insert);
		text = next.text;
		caret = next.caret;
		await tick();
		el?.focus();
		el?.setSelectionRange(next.caret, next.caret);
	}

	/** Handles the list's keys while it is open; true when the key was used. */
	export function keydown(e: KeyboardEvent): boolean {
		if (!open) return false;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			const step = e.key === 'ArrowDown' ? 1 : -1;
			activeKey = options[(activeIndex + step + options.length) % options.length].key;
		} else if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
			void pick(options[activeIndex]);
		} else if (e.key === 'Escape') {
			dismissed = tokenKey;
		} else return false;
		e.preventDefault();
		return true;
	}
</script>

{#if open}
	<ul
		id={listId}
		role="listbox"
		aria-label={token?.trigger === '!'
			? t('dashboard.quickAdd.suggest.priorities')
			: token?.trigger === '+'
				? t('dashboard.quickAdd.suggest.projects')
				: t('dashboard.quickAdd.suggest.labels')}
		class="absolute left-0 right-0 top-full z-20 mt-1 max-h-60 overflow-auto rounded-lg border border-gray-200 bg-white shadow-lg dark:border-gray-600 dark:bg-gray-800 p-0 m-0 list-none"
	>
		{#each options as o, i (o.key)}
			<li
				id={optionId(o)}
				role="option"
				aria-selected={i === activeIndex}
				class="flex items-center gap-2 px-3 py-2 cursor-pointer text-sm text-gray-900 dark:text-white {i ===
				activeIndex
					? 'bg-primary-50 dark:bg-gray-700'
					: 'hover:bg-gray-50 dark:hover:bg-gray-700'}"
				onmousedown={(e) => {
					e.preventDefault();
					void pick(o);
				}}
			>
				{#if o.priority}
					<span data-priority={o.priority}>{o.label}</span>
					<span class="ml-auto text-xs text-gray-500 dark:text-gray-400">{o.insert}</span>
				{:else}
					<span>{o.label}</span>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
