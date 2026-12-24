/**
 * Keeps the keyboard user's place. When the focused element disappears (an inline editor closes, a dialog ends, a
 * deleted row goes away), browsers drop the focus to the top of the page. `keepFocus` gives it to what took the
 * element's place, or else to what had the focus before (the button that opened the dialog).
 */

export const FOCUSABLE =
	'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** The elements inside (or the element itself) that take focus and can be seen. */
export function focusables(root: Element): HTMLElement[] {
	const found = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
	if (root.matches(FOCUSABLE)) found.unshift(root as HTMLElement);
	return found.filter((el) => el.checkVisibility({ visibilityProperty: true }) && !el.closest('[inert]'));
}

/** Where an element was: its ancestors up to the page (or dialog) it is on, and which child of each it was in. */
interface Place {
	el: HTMLElement;
	id: string;
	up: { parent: Element; index: number }[];
}

/** An ancestor that is not a place inside the page any more: looking for a neighbour stops there. */
const BOUNDARY = 'main, header, nav, dialog, [popover], [data-page], body';

function placeOf(el: HTMLElement): Place {
	const up: Place['up'] = [];
	let node: Element = el;
	while (node.parentElement && !node.matches(BOUNDARY)) {
		const parent: Element = node.parentElement;
		if (parent.matches(BOUNDARY)) break;
		up.push({ parent, index: [...parent.children].indexOf(node) });
		node = parent;
	}
	return { el, id: el.id, up };
}

/** The element to focus for a place that is gone: the same id elsewhere, or what is in its position now. */
function successorOf(place: Place): HTMLElement | null {
	if (place.el.isConnected) return focusables(place.el)[0] === place.el ? place.el : null;
	const moved = place.id ? document.getElementById(place.id) : null;
	if (moved && focusables(moved)[0] === moved) return moved;
	for (const { parent, index } of place.up) {
		if (!parent.isConnected) continue;
		const child = parent.children[Math.min(index, parent.children.length - 1)];
		return (child && focusables(child)[0]) ?? focusables(parent)[0] ?? null;
	}
	return null;
}

/** On a phone, focusing a text field opens the on-screen keyboard: never without the user asking. */
const bringsKeyboard = (el: HTMLElement) =>
	el.matches('input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"]), textarea') &&
	window.matchMedia('(pointer: coarse)').matches;

const HISTORY = 8;

export interface FocusKeeper {
	/** Another page is opening: nothing of this one is a place to return to. */
	forget: () => void;
	stop: () => void;
}

export function keepFocus(): FocusKeeper {
	/** Latest first. */
	let history: Place[] = [];

	const onFocusIn = (e: FocusEvent) => {
		const el = e.target;
		if (!(el instanceof HTMLElement) || el === document.body) return;
		history = [placeOf(el), ...history.filter((p) => p.el !== el)].slice(0, HISTORY);
	};

	// A click on plain text takes the focus away on purpose.
	const onClick = () => {
		if (
			document.activeElement === document.body &&
			history[0]?.el.isConnected &&
			!history[0].el.matches(':disabled')
		)
			history = [];
	};

	const restore = () => {
		if (!history.length || (document.activeElement && document.activeElement !== document.body)) return;
		// Still there: the focus was only taken by `disabled` while something is saved, or left on purpose.
		if (history[0].el.isConnected && history[0].el.matches(':disabled')) return;
		for (const place of history) {
			const next = successorOf(place);
			if (!next || bringsKeyboard(next)) continue;
			next.focus({ preventScroll: next === place.el });
			if (document.activeElement === next) return;
		}
	};

	const observer = new MutationObserver(restore);
	observer.observe(document.body, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ['disabled']
	});
	document.addEventListener('focusin', onFocusIn);
	document.addEventListener('click', onClick);
	return {
		forget: () => (history = []),
		stop: () => {
			observer.disconnect();
			document.removeEventListener('focusin', onFocusIn);
			document.removeEventListener('click', onClick);
		}
	};
}

/** For a row of buttons that scrolls sideways on a phone: `{@attach inRow(isChosen)}` brings the chosen one into view. */
export const inRow = (chosen: boolean) => (el: HTMLElement) => {
	const row = el.parentElement;
	if (chosen && row) row.scrollLeft = el.offsetLeft - row.offsetLeft - (row.clientWidth - el.offsetWidth) / 2;
};
