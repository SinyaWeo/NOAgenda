import { fmt, t } from '#lib/i18n/index.js';
import { showToast } from '#lib/toast.svelte.js';
import type { Task } from '#lib/types.js';

/**
 * The fields that set a task's status. Ticking a repeating task names the cycle meant (its due date), so that the same
 * tick sent twice (offline queue, two windows) cannot complete the next cycle too.
 */
export function statusFields(
	task: Pick<Task, 'repeatAfter' | 'dueDate'> | null | undefined,
	status: string | null
): { status: string | null; cycleDue?: string | null } {
	return { status, ...cycleOf(task, status) };
}

/** Just the cycle part, for a change that completes the task in another way (dropping it in a "done" bucket). */
export function cycleOf(
	task: Pick<Task, 'repeatAfter' | 'dueDate'> | null | undefined,
	status: string | null | undefined
): { cycleDue?: string | null } {
	return status === 'done' && task?.repeatAfter ? { cycleDue: task.dueDate ?? null } : {};
}

/**
 * Completing a repeating task does not leave it done: the server reopens it with the next due date,
 * unless its series has ended (last counted occurrence, or no date left before its end date).
 * When either just happened, say so and return true (the caller then skips its generic "saved" message).
 */
export function announceRecurrence(
	requestedStatus: unknown,
	before: string | null | undefined,
	updated: Task
): boolean {
	if (requestedStatus !== 'done' || before === 'done') return false;
	if (!updated.repeatAfter) return false;
	if (updated.status === 'done') {
		showToast(t('tasks.repeat.finished'), 'success', 5000);
		return true;
	}
	if (!updated.dueDate) return false;
	showToast(
		t('tasks.repeat.nextCycle', {
			date: updated.dueHasTime ? fmt.date(updated.dueDate) : fmt.day(updated.dueDate)
		}),
		'success',
		5000
	);
	return true;
}
