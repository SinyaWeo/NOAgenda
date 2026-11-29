import { userTimeZone } from '#lib/auth.svelte.js';
import { formatTaskDate, isOverdue as overdueIn, pastProjectDeadline } from '#lib/dates.js';
import { t } from '#lib/i18n/index.js';
import type { Task } from '#lib/types.js';

/** Past due and not done, in the signed-in user's zone (see `isOverdue` in lib/dates.ts). */
export function isOverdue(task: Task): boolean {
	return overdueIn(task, userTimeZone());
}

/**
 * The warning for an open task due after the project deadline it lives under ("After the project deadline
 * (10 Jan)"), or null when it fits. Such a task is allowed; lists only flag it.
 */
export function deadlineWarning(task: Task): string | null {
	if (!task.projectDeadline || !pastProjectDeadline(task, userTimeZone())) return null;
	const date = formatTaskDate(task.projectDeadline.date, task.projectDeadline.hasTime);
	return t('tasks.details.afterProjectDeadline', { date });
}
