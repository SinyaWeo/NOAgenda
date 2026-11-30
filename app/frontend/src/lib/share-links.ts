import { dayBounds } from '#lib/calendar.js';
import type { SharedNode, SharedView } from '#lib/types-misc.js';

/**
 * The page a share link opens. The token (the only credential) is the fragment, which browsers never send
 * to a server, so it does not end up in web server or proxy logs.
 */
export function shareUrl(rawToken: string, origin: string): string {
	return `${origin.replace(/\/+$/, '')}/shared#${encodeURIComponent(rawToken)}`;
}

/** The token from `location.hash` ('#nos_...'); '' when there is none. */
export function tokenFromHash(hash: string): string {
	const raw = hash.replace(/^#/, '').trim();
	try {
		return decodeURIComponent(raw);
	} catch {
		return '';
	}
}

/** A picked expiry day ("2026-12-31") as the last instant of that day in `timeZone`; '' = no expiry. */
export function expiryFromDay(day: string, timeZone: string): string | undefined {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
	return dayBounds(day, timeZone).end.toISOString();
}

export interface SharedTreeNode extends SharedNode {
	children: SharedTreeNode[];
}

/**
 * The flat list of a share link as a tree under its root: projects before tasks, then by position.
 * Null when the root is missing.
 */
export function sharedTree(view: SharedView): SharedTreeNode | null {
	const byId = new Map<number, SharedTreeNode>(view.nodes.map((n) => [n.id, { ...n, children: [] }]));
	const root = byId.get(view.rootId);
	if (!root) return null;
	for (const n of byId.values()) {
		if (n.id === view.rootId || n.parentId === null) continue;
		byId.get(n.parentId)?.children.push(n);
	}
	const order = (a: SharedTreeNode, b: SharedTreeNode) =>
		(a.type === b.type ? 0 : a.type === 'project' ? -1 : 1) || (a.position ?? 0) - (b.position ?? 0);
	for (const n of byId.values()) n.children.sort(order);
	return root;
}

/** How many tasks below a node (at any depth) are done, out of how many. */
export function taskCounts(node: SharedTreeNode): { done: number; total: number } {
	let done = 0;
	let total = 0;
	const walk = (n: SharedTreeNode) => {
		for (const c of n.children) {
			if (c.type === 'task') {
				total++;
				if (c.status === 'done') done++;
			}
			walk(c);
		}
	};
	walk(node);
	return { done, total };
}
