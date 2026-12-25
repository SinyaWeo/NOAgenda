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
