<script lang="ts">
	import { pageTitle } from '#lib/page-title.svelte.js';

	/** Names the page in the browser tab and history. Use it on pages without a `PageHeader`. */
	let { title }: { title: string } = $props();

	$effect(() => {
		const mine = title;
		pageTitle.current = mine;
		return () => {
			// The next page may have set its own already.
			if (pageTitle.current === mine) pageTitle.current = '';
		};
	});
</script>
