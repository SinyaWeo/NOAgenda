<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Input } from 'flowbite-svelte';
	import Menu from '#lib/components/Menu.svelte';
	import { t } from '#lib/i18n/index.js';
	import { filterProjectTree } from '#lib/project-tree.js';
	import type { Project } from '#lib/types.js';

	/** A button that opens a box to pick one project: a search box above the projects, shown as a tree. */
	let {
		projects,
		id,
		label,
		title,
		buttonClass,
		button,
		isOpen = $bindable(false),
		onpick
	}: {
		projects: Project[];
		/** The button's element id, unique on the page. */
		id: string;
		label: string;
		title?: string;
		buttonClass?: string;
		button: Snippet;
		isOpen?: boolean;
		onpick: (project: Project) => void;
	} = $props();

	let query = $state('');
	const rows = $derived(filterProjectTree(projects, query));

	function pick(project: Project) {
		isOpen = false;
		query = '';
		onpick(project);
	}
</script>

<Menu
	{id}
	{label}
	{title}
	{buttonClass}
	{button}
	kind="panel"
	bind:isOpen
	class="w-64"
	onclose={() => (query = '')}
>
	{#if projects.length}
		<div class="p-2">
			<Input
				type="search"
				size="sm"
				bind:value={query}
				placeholder={t('inbox.searchProjects')}
				aria-label={t('inbox.searchProjects')}
			/>
		</div>
	{/if}
	<ul class="max-h-64 overflow-y-auto list-none m-0 py-2 text-sm">
		{#each rows as { project, depth } (project.id)}
			<li>
				<button type="button" class="menu-item" onclick={() => pick(project)}>
					<span class="block truncate" style:padding-left="{depth * 0.75}rem">
						{project.name ?? project.title}
					</span>
				</button>
			</li>
		{:else}
			<li class="px-4 py-2 text-gray-500 dark:text-gray-400">
				{t(projects.length ? 'inbox.noMatch' : 'inbox.noProjects')}
			</li>
		{/each}
	</ul>
</Menu>
