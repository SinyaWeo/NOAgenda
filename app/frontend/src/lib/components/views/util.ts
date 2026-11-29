import { userTimeZone } from '#lib/auth.svelte.js';
import { isOverdue as overdueIn } from '#lib/dates.js';
import type { Task } from '#lib/types.js';

/** Past due and not done, in the signed-in user's zone (see `isOverdue` in lib/dates.ts). */
export function isOverdue(task: Task): boolean {
	return overdueIn(task, userTimeZone());
}
