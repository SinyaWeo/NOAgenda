<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';

	/**
	 * A new page for every id. SvelteKit would keep the component when only the id changes, and an answer that
	 * comes late (a slow save) would then be shown, and edited, under the next id.
	 */
	let { children }: { children: Snippet } = $props();
</script>

{#key page.params.docId}
	{@render children()}
{/key}
