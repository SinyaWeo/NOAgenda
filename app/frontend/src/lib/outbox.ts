/**
 * Rules of the offline queue (`outbox.svelte.ts`): which changes may wait for a connection, and what to do
 * with each answer when they are sent.
 *
 * Only small changes that do not depend on what else changed meanwhile are queued: creating a task or an
 * idea, and ticking a task, an idea or a checklist item done or open again. Anything else needs a connection.
 */

export type QueueMethod = 'POST' | 'PUT' | 'PATCH';

export interface OutboxEntry {
	id: string;
	method: QueueMethod;
	path: string;
	body: unknown;
	createdAt: number;
}

interface Rule {
	method: QueueMethod;
	path: RegExp;
	/** The only body fields allowed (none given: any body). */
	fields?: readonly string[];
}

const RULES: readonly Rule[] = [
	{ method: 'POST', path: /^\/tasks$/ },
	{ method: 'POST', path: /^\/ideas$/ },
	{ method: 'PUT', path: /^\/tasks\/\d+$/, fields: ['status', 'cycleDue'] },
	{ method: 'PUT', path: /^\/ideas\/\d+$/, fields: ['done'] },
	{ method: 'PATCH', path: /^\/tasks\/\d+\/checklist\/\d+$/, fields: ['done'] }
];

const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/** True when this change may be queued while offline. */
export function isQueueable(method: string, path: string, body: unknown): boolean {
	return RULES.some((rule) => {
		if (rule.method !== method || !rule.path.test(path)) return false;
		if (!rule.fields) return isRecord(body);
		const fields = rule.fields;
		return (
			isRecord(body) && Object.keys(body).length > 0 && Object.keys(body).every((k) => fields.includes(k))
		);
	});
}

/**
 * What to do with a queued change after sending it:
 * - `done`: saved;
 * - `dropped`: refused for good (the item is gone, archived, no longer allowed...), so it is removed;
 * - `retry`: no answer, or the server is busy or failing: keep it and stop for now;
 * - `blocked`: the account has to set up 2FA first: keep it until that is done;
 * - `signedOut`: the session ended: stop; ending the session deletes the queue with the other offline data.
 */
export type ReplayOutcome = 'done' | 'dropped' | 'retry' | 'blocked' | 'signedOut';

export function replayOutcome(status: number | 'network', needsMfaSetup = false): ReplayOutcome {
	if (needsMfaSetup) return 'blocked';
	if (status === 'network') return 'retry';
	if (status >= 200 && status < 300) return 'done';
	if (status === 401) return 'signedOut';
	if (status === 408 || status === 429 || status >= 500) return 'retry';
	return 'dropped';
}

/** Parse a stored queue, keeping only well-formed entries that are still allowed. */
export function parseOutbox(raw: string | null): OutboxEntry[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(e): e is OutboxEntry =>
				isRecord(e) &&
				typeof e.id === 'string' &&
				typeof e.path === 'string' &&
				typeof e.method === 'string' &&
				typeof e.createdAt === 'number' &&
				isQueueable(e.method, e.path, e.body)
		);
	} catch {
		return [];
	}
}
