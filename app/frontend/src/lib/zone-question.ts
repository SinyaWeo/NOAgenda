import type { User } from './types';

const UTC = new Set(['UTC', 'Etc/UTC', 'Etc/UCT', 'Etc/GMT', 'GMT', 'UCT', 'Zulu']);
const key = (userId: number) => `noa.zoneKept.${userId}`;

export const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/**
 * The browser's zone, when it is worth asking about: the account counts its days in UTC, which older invited accounts got
 * without anybody choosing it, and this browser is somewhere else. Null when there is nothing to ask, or it was
 * answered here before (`keepUtc`).
 */
export function zoneToOffer(user: Pick<User, 'id' | 'timezone'>, zone = browserZone()): string | null {
	if (!UTC.has(user.timezone ?? 'UTC') || UTC.has(zone)) return null;
	try {
		return localStorage.getItem(key(user.id)) ? null : zone;
	} catch {
		return null; // the answer could not be remembered, so do not ask every time
	}
}

/** The user wants UTC: do not ask again in this browser. */
export function keepUtc(userId: number): void {
	try {
		localStorage.setItem(key(userId), '1');
	} catch {
		// asked again at most until the page is closed
	}
}
