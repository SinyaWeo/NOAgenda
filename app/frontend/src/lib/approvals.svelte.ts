import { apiGetAuth } from './api';

/** How many changes of the user's API tokens wait for approval (`/approvals`). `pendingApprovals.current`. */
export const pendingApprovals = $state<{ current: number }>({ current: 0 });

/** Ask again; a failure (offline, signed out) keeps the last number. */
export async function refreshPendingApprovals(): Promise<void> {
	try {
		pendingApprovals.current = (await apiGetAuth<{ pending: number }>('/approvals/count')).pending;
	} catch (_) {}
}
