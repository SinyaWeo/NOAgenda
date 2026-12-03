<script lang="ts">
	import { Dropdown, DropdownGroup, DropdownItem, Input } from 'flowbite-svelte';
	import { t } from '#lib/i18n/index.js';
	import { filterProjectTree } from '#lib/project-tree.js';
	import type { Project } from '#lib/types.js';

	/** A dropdown that picks one project: a search box above the projects, shown as a tree. */
	let {
		projects,
		triggeredBy,
		isOpen = $bindable(false),
		onpick
	}: {
		projects: Project[];
		/** CSS selector of the button that opens it. */
		triggeredBy: string;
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

<Dropdown {triggeredBy} bind:isOpen placement="bottom-end" class="w-64" onclose={() => (query = '')}>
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
	<DropdownGroup class="max-h-64 overflow-y-auto">
		{#each rows as { project, depth } (project.id)}
			<DropdownItem onclick={() => pick(project)}>
				<span class="block truncate" style:padding-left="{depth * 0.75}rem">
					{project.name ?? project.title}
				</span>
			</DropdownItem>
		{:else}
			<DropdownItem disabled>{t(projects.length ? 'inbox.noMatch' : 'inbox.noProjects')}</DropdownItem>
		{/each}
	</DropdownGroup>
</Dropdown>
