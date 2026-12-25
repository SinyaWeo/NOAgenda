import { goto } from '$app/navigation';
import { apiPostAuth } from './api';
import { errMessage } from './errors';
import { t } from './i18n';
import { showToast } from './toast.svelte';
import type { IdeaTarget } from './types-misc';

const running = new Set<number>();

/**
 * Turn an idea into a task or project and say so, with a button that opens the result (it may be somewhere else than
 * the page the idea was on). Null: it was not converted, or a first click on the same idea is still being answered.
 */
export async function convertIdea(
	id: number,
	to: IdeaTarget
): Promise<{ type: IdeaTarget; id: number } | null> {
	if (running.has(id)) return null;
	running.add(id);
	try {
		const created = await apiPostAuth<{ type: IdeaTarget; id: number }>(`/ideas/${id}/convert`, { to });
		showToast(t(`ideas.converted.${to}`), 'success', undefined, {
			label: t('common.open'),
			run: () => goto(`/${to === 'project' ? 'projects' : 'tasks'}/${created.id}`)
		});
		return created;
	} catch (e: unknown) {
		showToast(errMessage(e, t('ideas.convertFailed')), 'error');
		return null;
	} finally {
		running.delete(id);
	}
}
