<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';
	import { focusables } from '#lib/focus.js';
	import { setMenu } from './menu.js';

	/**
	 * A button and what it opens: a menu of `MenuItem`s, or (`kind="panel"`) a small box with other content. Opens
	 * with a click, Enter or Space and moves the focus in; Escape, a click outside or choosing an item closes it and
	 * the focus goes back to the button. Arrow keys, Home and End move between the items.
	 */
	let {
		id,
		label,
		title,
		buttonClass,
		button,
		kind = 'menu',
		class: cls,
		isOpen = $bindable(false),
		onopen,
		onclose,
		children
	}: {
		/** The button's element id, unique on the page. */
		id: string;
		/** What the button says to screen readers. */
		label: string;
		title?: string;
		buttonClass?: ClassValue;
		/** The button's content (an icon). */
		button: Snippet;
		kind?: 'menu' | 'panel';
		/** Size of the box, e.g. `w-48`. */
		class?: ClassValue;
		isOpen?: boolean;
		onopen?: () => void;
		onclose?: () => void;
		children: Snippet;
	} = $props();

	let trigger = $state<HTMLButtonElement>();
	let box = $state<HTMLElement>();

	const GAP = 6;
	const EDGE = 8;

	/** Under the button, their right edges aligned; above it when there is no room below. Never off the screen. */
	function place() {
		if (!trigger || !box) return;
		const from = trigger.getBoundingClientRect();
		const { offsetWidth: w, offsetHeight: h } = box;
		const { clientWidth: vw, clientHeight: vh } = document.documentElement;
		const below = from.bottom + GAP;
		const top = below + h <= vh - EDGE ? below : Math.max(EDGE, from.top - GAP - h);
		box.style.top = `${Math.min(top, Math.max(EDGE, vh - EDGE - h))}px`;
		box.style.left = `${Math.max(EDGE, Math.min(from.right - w, vw - EDGE - w))}px`;
	}

	const items = () => (box ? focusables(box).filter((el) => el !== box) : []);

	/** Close, and give the focus back to the button if it was inside. */
	function close() {
		if (box?.contains(document.activeElement)) trigger?.focus({ preventScroll: true });
		isOpen = false;
	}
	setMenu({ close });

	$effect(() => {
		if (!isOpen || !box) return;
		const shown = box;
		if (!shown.matches(':popover-open')) shown.showPopover();
		place();
		// A text field would bring up the keyboard of a phone over the box: there the box itself takes the focus.
		const first = items()[0];
		const typing = first instanceof HTMLInputElement && window.matchMedia('(pointer: coarse)').matches;
		(first && !typing ? first : shown).focus({ preventScroll: true });
		untrack(() => onopen?.());
		window.addEventListener('scroll', place, true);
		window.addEventListener('resize', place);
		const resized = new ResizeObserver(place);
		resized.observe(shown);
		return () => {
			resized.disconnect();
			window.removeEventListener('scroll', place, true);
			window.removeEventListener('resize', place);
			if (shown.isConnected && shown.matches(':popover-open')) shown.hidePopover();
			untrack(() => onclose?.());
		};
	});

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			// Only the menu closes, not an editor or a dialog around it.
			e.preventDefault();
			e.stopPropagation();
			close();
			return;
		}
		if (kind !== 'menu') return;
		if (e.key === 'Tab') {
			close(); // the browser then moves on from the button
			return;
		}
		const all = items();
		const at = all.indexOf(document.activeElement as HTMLElement);
		const to = {
			ArrowDown: at < all.length - 1 ? at + 1 : 0,
			ArrowUp: at > 0 ? at - 1 : all.length - 1,
			Home: 0,
			End: all.length - 1
		}[e.key];
		if (to === undefined) return;
		e.preventDefault();
		all[to]?.focus();
	}
</script>

<!-- `popovertarget`: a press on the button does not count as a click outside, so it can close the box again. -->
<button
	bind:this={trigger}
	type="button"
	{id}
	class={buttonClass}
	title={title ?? label}
	aria-label={label}
	aria-haspopup={kind === 'menu' ? 'menu' : 'dialog'}
	aria-expanded={isOpen}
	aria-controls="{id}-box"
	popovertarget="{id}-box"
	onclick={(e) => {
		e.preventDefault();
		if (isOpen) close();
		else isOpen = true;
	}}
>
	{@render button()}
</button>
<div
	bind:this={box}
	id="{id}-box"
	popover="auto"
	role={kind === 'menu' ? 'menu' : 'dialog'}
	aria-label={label}
	tabindex="-1"
	class={['menu-box', cls]}
	{onkeydown}
	ontoggle={(e) => {
		if (e.newState === 'closed') isOpen = false;
	}}
>
	{#if isOpen}{@render children()}{/if}
</div>
