<script lang="ts">
	import MoveToProjectButton from '#lib/components/MoveToProjectButton.svelte';
	import Menu from '#lib/components/Menu.svelte';
	import MenuItem from '#lib/components/MenuItem.svelte';
	import { DotsHorizontalOutline } from 'flowbite-svelte-icons';
	import { t } from '#lib/i18n/index.js';
	import type { Idea, IdeaTarget } from '#lib/types-misc.js';
	import type { Project } from '#lib/types.js';

	/**
	 * The actions of one of the viewer's own ideas, laid out like an Inbox row: "Move to project" and a "More"
	 * menu. A menu item is shown only when its callback is given.
	 */
	let {
		idea,
		idPrefix = 'idea',
		projects,
		onMove,
		onConvert,
		onUnfile,
		onEdit,
		onShare,
		onHistory,
		openHref,
		onDelete
	}: {
		idea: Idea;
		/** Prefix of the buttons' element ids, so two lists on one page never share one. */
		idPrefix?: string;
		/** Where it can be moved (without its current project). */
		projects: Project[];
		onMove: (project: Project) => void;
		onConvert: (to: IdeaTarget) => void;
		/** Take it out of its project. */
		onUnfile?: () => void;
		onEdit?: () => void;
		onShare?: () => void;
		onHistory?: () => void;
		/** A link to the idea on the Ideas page. */
		openHref?: string;
		onDelete?: () => void;
	} = $props();

	const targets: IdeaTarget[] = ['task', 'project'];
	let moveOpen = $state(false);
</script>

{#snippet menuItem(label: string, hint: string, action: () => void)}
	<MenuItem onclick={action}>
		<span class="block text-sm">{label}</span>
		<span class="block text-xs text-gray-500 dark:text-gray-400">{hint}</span>
	</MenuItem>
{/snippet}

<div class="flex items-center gap-1 shrink-0">
	<MoveToProjectButton
		id="{idPrefix}-move-{idea.id}"
		{projects}
		hint={t('ideas.moveHint')}
		bind:isOpen={moveOpen}
		onpick={onMove}
	/>
	<Menu
		id="{idPrefix}-more-{idea.id}"
		label={t('inbox.more')}
		buttonClass="shrink-0 rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-white"
		class="w-72"
	>
		{#snippet button()}<DotsHorizontalOutline class="w-4 h-4" />{/snippet}
		{#each targets as to (to)}
			{@render menuItem(t(`ideas.convertTo.${to}`), t(`ideas.convertHint.${to}`), () => onConvert(to))}
		{/each}
		{#if onUnfile && idea.project}
			{@render menuItem(t('ideas.removeFromProject'), t('ideas.removeFromProjectHint'), onUnfile)}
		{/if}
		{#if onEdit || onShare || onHistory || openHref}
			<div class="menu-divider" role="separator"></div>
		{/if}
		{#if onEdit}<MenuItem onclick={onEdit}>{t('common.edit')}</MenuItem>{/if}
		{#if onShare}<MenuItem onclick={onShare}>{t('ideas.shareWith')}</MenuItem>{/if}
		{#if onHistory}<MenuItem onclick={onHistory}>{t('tasks.history.title')}</MenuItem>{/if}
		{#if openHref}<MenuItem href={openHref}>{t('ideas.openInIdeas')}</MenuItem>{/if}
		{#if onDelete}
			<div class="menu-divider" role="separator"></div>
			<MenuItem onclick={onDelete} class="text-red-700 dark:text-red-400">
				{t('common.delete')}
			</MenuItem>
		{/if}
	</Menu>
</div>
