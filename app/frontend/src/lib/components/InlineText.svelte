<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button, Input, Textarea } from 'flowbite-svelte';
	import { EditOutline } from 'flowbite-svelte-icons';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { t } from '#lib/i18n/index.js';

	interface Props {
		value: string;
		/**
		 * Saves the new value; `was` is the text the editing started from. Resolve to false to stay in edit mode (e.g.
		 * the save failed), or to `{ seen }` to stay there against a text that somebody else has saved meanwhile.
		 */
		onSave: (value: string, was: string) => Promise<boolean | { seen: string }>;
		/** What the pencil button says to screen readers, e.g. "Edit description". */
		label: string;
		multiline?: boolean;
		/** An empty value is not allowed (e.g. a title). */
		required?: boolean;
		maxlength?: number;
		/** The value as displayed; defaults to plain text. */
		display?: Snippet;
		/** Shown instead of the value while it is empty. */
		emptyText?: string;
	}
	let {
		value,
		onSave,
		label,
		multiline = false,
		required = false,
		maxlength,
		display,
		emptyText = ''
	}: Props = $props();

	let editing = $state(false);
	let draft = $state('');
	let base = $state('');
	let saving = $state(false);

	function start() {
		draft = base = value;
		editing = true;
	}

	async function save(e: Event) {
		e.preventDefault();
		const next = multiline ? draft : draft.trim();
		if ((required && !next.trim()) || saving) return;
		if (next === base || next === value) {
			editing = false;
			return;
		}
		saving = true;
		try {
			const saved = await onSave(next, base);
			if (typeof saved === 'object') base = saved.seen;
			else if (saved) editing = false;
		} finally {
			saving = false;
		}
	}

	/** Leave without saving; what was written is thrown away only after a question. */
	async function cancel() {
		if (saving) return;
		if (
			draft !== base &&
			!(await confirmDialog(t('common.discard.question'), { confirmLabel: t('common.discard.confirm') }))
		)
			return;
		editing = false;
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault(); // or the same key press would close the question again
			void cancel();
		} else if (multiline && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			void save(e);
		}
	}
</script>

{#if editing}
	<form onsubmit={save} class="flex flex-col gap-2 w-full">
		{#if multiline}
			<Textarea bind:value={draft} rows={5} {maxlength} aria-label={label} autofocus onkeydown={onKeydown} />
		{:else}
			<Input bind:value={draft} {required} {maxlength} aria-label={label} autofocus onkeydown={onKeydown} />
		{/if}
		<div class="flex gap-2">
			<Button type="submit" size="xs" disabled={saving || (required && !draft.trim())}>
				{saving ? t('common.saving') : t('common.save')}
			</Button>
			<Button type="button" size="xs" color="light" onclick={cancel}>
				{t('common.cancel')}
			</Button>
		</div>
	</form>
{:else}
	<div class="flex items-start gap-2 min-w-0">
		<div class="min-w-0">
			{#if display}
				{@render display()}
			{:else if value}
				<span class="block whitespace-pre-wrap break-words">{value}</span>
			{:else}
				<span class="block text-gray-500 dark:text-gray-400 italic">{emptyText}</span>
			{/if}
		</div>
		<button
			type="button"
			class="shrink-0 p-1 rounded text-gray-500 hover:text-primary-600 dark:text-gray-400 dark:hover:text-primary-400"
			aria-label={label}
			title={label}
			onclick={start}
		>
			<EditOutline class="w-4 h-4" />
		</button>
	</div>
{/if}
