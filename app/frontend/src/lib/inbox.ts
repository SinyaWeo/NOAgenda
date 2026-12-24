import { statusFields } from '#lib/recurrence.js';
import type { Task } from '#lib/types.js';

/** One row of the Inbox: a task or an idea captured without a project and not sorted yet. */
export type InboxItem =
	| { kind: 'task'; id: number; text: string; createdAt: string; task: Task }
	| { kind: 'idea'; id: number; text: string; createdAt: string };

/** What sorting a row does; each takes it out of the Inbox. */
export type InboxAction =
	| { type: 'move'; projectId: number }
	/** Keep it outside any project: a task stays in the user's tasks, an idea in Ideas. */
	| { type: 'keep' }
	| { type: 'done' };

/** One `PUT` to the API. */
export interface InboxWrite {
	path: string;
	body: Record<string, unknown>;
}

const pathOf = (item: InboxItem) => (item.kind === 'task' ? `/tasks/${item.id}` : `/ideas/${item.id}`);

/** The write that sorts `item` with `action`. */
export function inboxWrite(item: InboxItem, action: InboxAction): InboxWrite {
	const path = pathOf(item);
	switch (action.type) {
		case 'move':
			return {
				path,
				body: item.kind === 'task' ? { parentId: action.projectId } : { projectId: action.projectId }
			};
		case 'keep':
			return { path, body: { inbox: false } };
		case 'done':
			return { path, body: item.kind === 'task' ? { ...statusFields(item.task, 'done') } : { done: true } };
	}
}

/**
 * The writes, in order, that put `item` back in the Inbox as it was before `action`, or null when that is not
 * possible (completing a repeating task starts its next cycle instead). A task needs `inbox: true` in its own
 * write after the others: the API only lets a task without a parent into the Inbox, judged before the write.
 */
export function inboxUndo(item: InboxItem, action: InboxAction): InboxWrite[] | null {
	const path = pathOf(item);
	if (item.kind === 'idea') {
		const body: Record<string, unknown> = { inbox: true };
		if (action.type === 'move') body.projectId = null;
		if (action.type === 'done') body.done = false;
		return [{ path, body }];
	}
	if (action.type === 'done' && (item.task.repeatAfter ?? 0) > 0) return null;
	const before: InboxWrite[] = [];
	if (action.type === 'move') before.push({ path, body: { parentId: null } });
	if (action.type === 'done') before.push({ path, body: { status: item.task.status ?? 'open' } });
	return [...before, { path, body: { inbox: true } }];
}
