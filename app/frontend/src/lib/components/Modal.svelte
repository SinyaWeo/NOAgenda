<script lang="ts">
	import { CloseButton, Modal as FlowbiteModal, type ModalProps } from 'flowbite-svelte';
	import { closeWithEscape } from '#lib/dialogs.js';
	import { FOCUSABLE } from '#lib/focus.js';
	import { t } from '#lib/i18n/index.js';

	/**
	 * The app's dialog: Flowbite's, with its title as the accessible name, a translated close button, and the focus
	 * starting in the content instead of on that button. Always use this one.
	 */
	let {
		title,
		open = $bindable(false),
		children,
		footer,
		...rest
	}: Omit<ModalProps, 'title' | 'header' | 'dismissable'> & { title: string } = $props();

	/** Flowbite focuses `[data-autofocus]` first, in a microtask after the dialog has opened. */
	function startInContent(dialog: HTMLElement) {
		if (dialog.querySelector('[data-autofocus]')) return;
		// The dialog is not on screen yet, so do not ask what can be seen.
		const first = [...dialog.querySelectorAll(FOCUSABLE)].find((el) => !el.closest('[data-dialog-header]'));
		first?.setAttribute('data-autofocus', '');
	}

	/**
	 * The browser reports "opened" a moment later, and Flowbite then sets `open` to true once more: with Escape pressed
	 * in between, the closed dialog came back.
	 */
	function ignoreLateOpen(dialog: HTMLElement) {
		const onToggle = (e: ToggleEvent) => {
			if (e.newState === 'open') e.stopImmediatePropagation();
		};
		dialog.addEventListener('toggle', onToggle, true);
		return () => dialog.removeEventListener('toggle', onToggle, true);
	}

	/**
	 * A dialog whose page decides about closing (`oncancel`) must be asked every time. Chromium lets a page refuse "back" on
	 * a phone only once between two clicks, and then closes the dialog whatever it says: open it again and ask as usual.
	 * (Escape never gets that far: `closeWithEscape`.)
	 */
	function keepAsking(dialog: HTMLElement) {
		if (!(dialog instanceof HTMLDialogElement)) return;
		let forced = false;
		let focused: Element | null = null;
		const onCancel = (e: Event) => {
			if (e.target !== dialog || e.cancelable || !rest.oncancel) return;
			e.stopImmediatePropagation();
			forced = true;
			focused = document.activeElement;
		};
		const onClose = (e: Event) => {
			if (e.target !== dialog || !forced) return;
			e.stopImmediatePropagation();
			forced = false;
			if (!dialog.isConnected || dialog.open) return;
			dialog.showModal();
			if (focused instanceof HTMLElement) focused.focus();
			dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
		};
		/** Flowbite takes "closed" for the end of the dialog. */
		const onToggle = (e: ToggleEvent) => {
			if (e.newState === 'closed' && (forced || dialog.open)) e.stopImmediatePropagation();
		};
		dialog.addEventListener('cancel', onCancel, true);
		dialog.addEventListener('close', onClose, true);
		dialog.addEventListener('toggle', onToggle, true);
		return () => {
			dialog.removeEventListener('cancel', onCancel, true);
			dialog.removeEventListener('close', onClose, true);
			dialog.removeEventListener('toggle', onToggle, true);
		};
	}
</script>

<FlowbiteModal
	bind:open
	aria-label={title}
	{footer}
	{...rest}
	dismissable={false}
	{@attach (dialog: HTMLElement) => {
		startInContent(dialog);
		const stops = [ignoreLateOpen(dialog), keepAsking(dialog), closeWithEscape(dialog)];
		return () => stops.forEach((stop) => stop?.());
	}}
>
	{#snippet header()}
		<div class="flex items-center justify-between w-full gap-3" data-dialog-header>
			<h3 class="m-0">{title}</h3>
			<CloseButton ariaLabel={t('common.close')} />
		</div>
	{/snippet}
	{@render children?.()}
</FlowbiteModal>
