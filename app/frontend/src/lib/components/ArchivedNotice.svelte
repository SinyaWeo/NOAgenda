<script lang="ts">
	import { t } from '#lib/i18n/index.js';
	import type { ArchivedRoot, NodeType } from '#lib/types.js';
	import { Alert, Button } from 'flowbite-svelte';

	interface Props {
		/** The task or project being shown. */
		node: { id: number; type: NodeType };
		/** The archived node that makes it read-only (itself or a project above it). */
		root: ArchivedRoot;
		/** Offered only on the archived node itself, to someone who may unarchive it. */
		onRestore?: () => void | Promise<void>;
		busy?: boolean;
	}
	let { node, root, onRestore, busy = false }: Props = $props();

	const self = $derived(root.id === node.id);
	const rootTitle = $derived(root.title ?? t('archive.untitled'));
</script>

<Alert color="yellow" class="mb-4" data-testid="archived-notice">
	<div class="flex flex-wrap items-center gap-3">
		<span class="flex-1 min-w-0">
			{#if self}
				{t(node.type === 'project' ? 'archive.notice.project' : 'archive.notice.task')}
			{:else}
				{t(root.type === 'project' ? 'archive.notice.insideProject' : 'archive.notice.insideTask', {
					title: rootTitle
				})}
			{/if}
		</span>
		{#if self && onRestore}
			<Button size="xs" disabled={busy} onclick={onRestore}>{t('archive.restore')}</Button>
		{:else if !self}
			<Button size="xs" color="light" href="/{root.type === 'project' ? 'projects' : 'tasks'}/{root.id}">
				{t('archive.notice.openRoot', { title: rootTitle })}
			</Button>
		{/if}
	</div>
</Alert>
