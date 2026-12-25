import { apiGetAuth, apiPatchAuth, apiPutAuth } from './api';
import { confirmDialog } from './confirm.svelte';
import { errMessage } from './errors';
import { t } from './i18n';
import { showToast } from './toast.svelte';
import type { Node } from './types';

/** What a move does to who can see the item (`GET /nodes/:id/move-check`); who that is, is not said. */
export interface AudienceChange {
	opens: boolean;
	closes: boolean;
}

/** The question before a move that changes who can see `item`; null: nobody gains or loses it, so do not ask. */
export function moveQuestion(change: AudienceChange, item: string, target: string): string | null {
	const { opens, closes } = change;
	if (opens && closes) return t('views.mindmap.moveConfirm.both', { item, target });
	if (opens) return t('views.mindmap.moveConfirm.opens', { item, target });
	return closes ? t('views.mindmap.moveConfirm.closes', { item, target }) : null;
}

const nameOf = (n: Pick<Node, 'id' | 'name' | 'title'>) => n.name ?? n.title ?? `#${n.id}`;

/**
 * Put `node` under `target` after a drop on a mind map: a drop is easily made by mistake, so it asks when the move
 * changes who can see the item, and every move can be undone. False: not moved (declined or refused, which it says).
 * `reload` draws the map again after an undo.
 */
export async function moveByDrop(node: Node, target: Node, reload: () => Promise<void>): Promise<boolean> {
	const url = `/nodes/${node.id}/move`;
	try {
		const change = await apiGetAuth<AudienceChange>(`${url}-check?parentId=${target.id}`);
		const question = moveQuestion(change, nameOf(node), nameOf(target));
		if (question && !(await confirmDialog(question, { confirmLabel: t('views.mindmap.moveConfirm.move') })))
			return false;
		await apiPatchAuth(url, { parentId: target.id });
	} catch (e: unknown) {
		showToast(errMessage(e, t('views.toast.moveFailed')), 'error');
		return false;
	}
	showToast(t('views.toast.moved'), 'success', undefined, {
		label: t('common.undo'),
		run: async () => {
			try {
				await apiPatchAuth(url, { parentId: node.parentId ?? null });
				// Leaving the project took a task out of its board column.
				if (node.type === 'task' && node.bucketId != null)
					await apiPutAuth(`/tasks/${node.id}`, { bucketId: node.bucketId });
			} catch (e: unknown) {
				showToast(errMessage(e, t('views.toast.moveFailed')), 'error');
			}
			await reload();
		}
	});
	return true;
}
