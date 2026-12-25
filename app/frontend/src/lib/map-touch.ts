/**
 * On a mind map (`{@attach mapPointer}` on the element around it): marks the node a mouse or a pen is over with
 * `data-mouse`. A browser gives a finger's touch to the nearest small control, so on a touch screen the dot that starts a
 * dependency answers only there and on a task that was tapped first (see `app.css`); otherwise a finger moves the task.
 *
 * The maps themselves then need: no choosing by dragging (`selectNodesOnDrag`), no drag threshold (the node would stay
 * behind the finger by the way it went before the browser saw a drag, more than its height on a small map), and
 * `ConnectionMode.Loose`, so that a link may be dropped anywhere on a task, also next to its bottom dot.
 */
export function mapPointer(map: HTMLElement) {
	let marked: Element | null = null;
	const note = (e: PointerEvent) => {
		const node =
			e.pointerType !== 'touch' && e.target instanceof Element
				? e.target.closest('.svelte-flow__node')
				: null;
		if (node === marked) return;
		marked?.removeAttribute('data-mouse');
		node?.setAttribute('data-mouse', '');
		marked = node;
	};
	map.addEventListener('pointerover', note, true);
	return () => map.removeEventListener('pointerover', note, true);
}

/** A press that goes less far than this (in pixels on the screen) is a click. */
const CLICK_SLOP = 4;

/**
 * Without a drag threshold the map calls every press a drag, and one node may lie partly on another: a click must not drop
 * it there. Give `start` and `moved` the events of the beginning and the end of a drag.
 */
export function dragDistance() {
	let from = { x: 0, y: 0 };
	const at = (e: MouseEvent | TouchEvent) => {
		const point = 'changedTouches' in e ? e.changedTouches[0] : e;
		return { x: point.clientX, y: point.clientY };
	};
	return {
		start: (e: MouseEvent | TouchEvent) => void (from = at(e)),
		moved: (e: MouseEvent | TouchEvent) => Math.hypot(at(e).x - from.x, at(e).y - from.y) >= CLICK_SLOP
	};
}
