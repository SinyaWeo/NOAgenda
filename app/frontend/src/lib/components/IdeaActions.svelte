<script lang="ts">
	import MoveToProjectButton from '#lib/components/MoveToProjectButton.svelte';
	import { Dropdown, DropdownDivider, DropdownItem } from 'flowbite-svelte';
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
	let moreOpen = $state(false);

	function run(action: () => void) {
		moreOpen = false;
		action();
	}
</script>

{#snippet menuItem(label: string, hint: string, action: () => void)}
	<DropdownItem onclick={() => run(action)}>
		<span class="block text-sm">{label}</span>
		<span class="block text-xs text-gray-500 dark:text-gray-400">{hint}</span>
	</DropdownItem>
{/snippet}

<div class="flex items-center gap-1 shrink-0">
	<MoveToProjectButton
		id="{idPrefix}-move-{idea.id}"
		{projects}
		hint={t('ideas.moveHint')}
		bind:isOpen={moveOpen}
		onpick={onMove}
	/>
	<button
		type="button"
		id="{idPrefix}-more-{idea.id}"
		class="shrink-0 rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-white"
		title={t('inbox.more')}
		aria-label={t('inbox.more')}
	>
		<DotsHorizontalOutline class="w-4 h-4" />
	</button>
	<Dropdown
		triggeredBy="#{idPrefix}-more-{idea.id}"
		bind:isOpen={moreOpen}
		placement="bottom-end"
		class="w-72"
	>
		{#each targets as to (to)}
			{@render menuItem(t(`ideas.convertTo.${to}`), t(`ideas.convertHint.${to}`), () => onConvert(to))}
		{/each}
		{#if onUnfile && idea.project}
			{@render menuItem(t('ideas.removeFromProject'), t('ideas.removeFromProjectHint'), onUnfile)}
		{/if}
		{#if onEdit || onShare || onHistory || openHref}
			<DropdownDivider />
		{/if}
		{#if onEdit}<DropdownItem onclick={() => run(onEdit)}>{t('common.edit')}</DropdownItem>{/if}
		{#if onShare}<DropdownItem onclick={() => run(onShare)}>{t('ideas.shareWith')}</DropdownItem>{/if}
		{#if onHistory}<DropdownItem onclick={() => run(onHistory)}>{t('tasks.history.title')}</DropdownItem>{/if}
		{#if openHref}<DropdownItem href={openHref}>{t('ideas.openInIdeas')}</DropdownItem>{/if}
		{#if onDelete}
			<DropdownDivider />
			<DropdownItem onclick={() => run(onDelete)} class="text-red-600 dark:text-red-400">
				{t('common.delete')}
			</DropdownItem>
		{/if}
	</Dropdown>
</div>
