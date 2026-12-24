<script lang="ts">
	import { Handle, Position, type NodeProps } from '@xyflow/svelte';
	import { t } from '#lib/i18n/index.js';
	import type { ProjectFlowNode } from '#lib/mindmap.js';

	/** A project on the map of all projects: its name and a button that shows or hides its tasks. */
	let { data }: NodeProps<ProjectFlowNode> = $props();
	const caption = $derived(
		data.busy
			? t('views.mindmap.loadingTasks')
			: data.open && data.shown < data.total
				? t('views.mindmap.someTasks', { shown: data.shown, total: data.total })
				: t('views.mindmap.tasks', { count: data.total })
	);
</script>

<Handle type="target" position={Position.Top} isConnectable={false} />
<div class="truncate" title={data.label}>{data.label}</div>
{#if data.total > 0}
	<!-- `nodrag`: pressing the button must not start moving the project. -->
	<button
		type="button"
		class="nodrag mt-1 rounded px-1.5 py-0.5 text-xs font-medium hover:bg-white/20 cursor-pointer"
		aria-expanded={data.open}
		aria-label="{caption}: {t(data.open ? 'views.mindmap.hideTasks' : 'views.mindmap.showTasks', {
			project: data.label
		})}"
		disabled={data.busy}
		onclick={data.onToggle}
	>
		{#if !data.busy}<span aria-hidden="true">{data.open ? '▾' : '▸'}</span>{/if}
		{caption}
	</button>
{/if}
<Handle type="source" position={Position.Bottom} isConnectable={false} />
