<script lang="ts">
	import { t } from '#lib/i18n/index.js';
	import { Input, Label } from 'flowbite-svelte';

	/** A project's start and due day as `<input type="date">` values ("2030-01-10", '' = none). Whole days only. */
	let { start = $bindable(''), due = $bindable('') }: { start?: string; due?: string } = $props();

	/** Day keys compare as text. */
	const startAfterDue = $derived(!!start && !!due && start > due);
</script>

<div>
	<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
		<div>
			<Label for="proj-start" class="mb-1">{t('projects.field.startDate')}</Label>
			<Input id="proj-start" type="date" bind:value={start} max={due || undefined} />
		</div>
		<div>
			<Label for="proj-due" class="mb-1">{t('projects.field.dueDate')}</Label>
			<Input id="proj-due" type="date" bind:value={due} min={start || undefined} />
		</div>
	</div>
	{#if startAfterDue}
		<p class="text-xs font-medium tone-red mt-1 mb-0" role="alert">{t('projects.dates.startAfterDue')}</p>
	{:else if due}
		<p class="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-0">{t('projects.dates.dueHint')}</p>
	{/if}
</div>
