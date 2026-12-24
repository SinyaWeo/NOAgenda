<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';
	import { getMenu } from './menu.js';

	/** One line of a `Menu`: a link or an action. The menu closes first, so the focus is back on its button. */
	let {
		href,
		onclick,
		current,
		class: cls,
		children
	}: {
		href?: string;
		onclick?: () => void;
		/** Marks the choice that applies now (and says so to screen readers); omit where nothing is chosen. */
		current?: boolean;
		class?: ClassValue;
		children: Snippet;
	} = $props();

	const menu = getMenu();
	const role = $derived(current === undefined ? 'menuitem' : 'menuitemradio');

	function choose() {
		menu.close();
		onclick?.();
	}
</script>

{#if href}
	<a {href} role="menuitem" tabindex="-1" class={['menu-item', cls]} onclick={choose}>{@render children()}</a>
{:else}
	<button
		type="button"
		{role}
		aria-checked={current}
		tabindex="-1"
		class={['menu-item', cls]}
		onclick={choose}
	>
		{@render children()}
	</button>
{/if}
