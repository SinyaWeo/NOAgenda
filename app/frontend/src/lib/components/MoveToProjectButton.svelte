<script lang="ts">
	import ProjectPickerMenu from '#lib/components/ProjectPickerMenu.svelte';
	import { FolderArrowRightOutline } from 'flowbite-svelte-icons';
	import { t } from '#lib/i18n/index.js';
	import type { Project } from '#lib/types.js';

	/** The "Move to project" button of an Inbox row or an idea, with its project picker. */
	let {
		id,
		projects,
		hint,
		isOpen = $bindable(false),
		onpick
	}: {
		/** The button's element id (unique on the page); the picker is attached to it. */
		id: string;
		projects: Project[];
		/** Tooltip saying what moving does; the Inbox's by default. */
		hint?: string;
		isOpen?: boolean;
		onpick: (project: Project) => void;
	} = $props();
</script>

<ProjectPickerMenu
	{id}
	{projects}
	bind:isOpen
	{onpick}
	label={t('inbox.moveTo')}
	title={hint ?? t('inbox.moveHint')}
	buttonClass="shrink-0 inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-primary-700 hover:bg-gray-100 dark:text-primary-400 dark:hover:bg-gray-700"
>
	{#snippet button()}
		<FolderArrowRightOutline class="w-4 h-4" />
		<span class="hidden sm:inline">{t('inbox.moveTo')}</span>
	{/snippet}
</ProjectPickerMenu>
