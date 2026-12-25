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
 * - `retry`: no answer, or the server is busy (also a 409 with the code `BUSY`) or failing: keep it and stop for now;
 * - `blocked`: the account has to set up 2FA first: keep it until that is done;
 * - `signedOut`: the session ended: stop; ending the session deletes the queue with the other offline data.
 */
export type ReplayOutcome = 'done' | 'dropped' | 'retry' | 'blocked' | 'signedOut';

export function replayOutcome(
	status: number | 'network',
	needsMfaSetup = false,
	busy = false
): ReplayOutcome {
	if (needsMfaSetup) return 'blocked';
	if (status === 'network') return 'retry';
	if (status >= 200 && status < 300) return 'done';
	if (status === 401) return 'signedOut';
	if (busy || status === 408 || status === 429 || status >= 500) return 'retry';
	return 'dropped';
}

/** A key nobody else has. (`crypto.randomUUID` exists only on https and localhost.) */
export const newKey = (): string =>
	Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** The queue with one more change, in the order they were made: one that waited for an answer comes in late. */
export const withEntry = (entries: readonly OutboxEntry[], entry: OutboxEntry): OutboxEntry[] =>
	[...entries, entry].sort((a, b) => a.createdAt - b.createdAt);

/** What the user wrote in a creation (to show it when the server refuses it); null for a tick. */
export function writtenText({ method, body }: Pick<OutboxEntry, 'method' | 'body'>): string | null {
	if (method !== 'POST' || !isRecord(body)) return null;
	const [text, title, description] = [body.text, body.title, body.description].map((v) =>
		typeof v === 'string' ? v : ''
	);
	if (text) return text;
	// Quick add repeats the title as the first line of the description.
	return description.startsWith(title)
		? description || null
		: [title, description].filter(Boolean).join('\n');
}

/** Parse a stored list of texts. */
export function parseTexts(raw: string | null): string[] {
	try {
		const parsed: unknown = JSON.parse(raw ?? '[]');
		return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : [];
	} catch {
		return [];
	}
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
