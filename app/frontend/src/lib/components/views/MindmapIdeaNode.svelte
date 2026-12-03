<script lang="ts">
	import type { NodeProps } from '@xyflow/svelte';
	import type { IdeaFlowNode } from '#lib/mindmap.js';

	/** An idea card on the mind map: its first line, under the name of its project when the map shows several. */
	let { data }: NodeProps<IdeaFlowNode> = $props();
</script>

{#if data.project}
	<div class="truncate text-[10px] font-semibold uppercase tracking-wide text-amber-700">{data.project}</div>
{/if}
<div class="truncate" title={data.fullText}>{data.text}</div>
