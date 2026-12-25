/** The open dialogs, in the order they were opened. */
const open: HTMLElement[] = [];

/**
 * Escape closes (or asks) the topmost dialog. Done here instead of by the browser: Chromium lets a page refuse Escape
 * only once between two clicks, and then closes the dialog whatever the page says.
 */
function onKeydown(e: KeyboardEvent) {
	if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
	// `inert`: fading out already.
	const top = open.findLast((dialog) => !dialog.inert);
	// A menu open in the dialog closes first, by itself.
	if (top?.querySelector(':popover-open')) return;
	e.preventDefault();
	if (!e.repeat) top?.dispatchEvent(new Event('cancel', { cancelable: true }));
}

/** Call it for a dialog that has opened; returns what to do once it is gone. */
export function closeWithEscape(dialog: HTMLElement): () => void {
	if (!open.length) document.addEventListener('keydown', onKeydown);
	open.push(dialog);
	return () => {
		open.splice(open.indexOf(dialog), 1);
		if (!open.length) document.removeEventListener('keydown', onKeydown);
	};
}
