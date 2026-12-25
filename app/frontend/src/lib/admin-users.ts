import { fold } from './fold';
import type { User } from './types';

/** Invited by an administrator and never activated: nobody uses the account yet. */
export const invitePending = (u: Pick<User, 'invitedAt' | 'isEmailConfirmed'>): boolean =>
	!!u.invitedAt && !u.isEmailConfirmed;

/** Who may be given somebody's projects: the backend refuses the others (`UserService.activeOwner`). */
export const possibleOwners = (users: User[], exceptId: number | undefined): User[] =>
	users.filter((u) => u.id !== exceptId && !u.isLocked && !invitePending(u));

/** The accounts whose username, name or email contains every word of `query`. */
export function findUsers(users: User[], query: string): User[] {
	const words = fold(query).split(/\s+/).filter(Boolean);
	if (!words.length) return users;
	return users.filter((u) => {
		const text = fold([u.username, u.name, u.email].filter(Boolean).join(' '));
		return words.every((w) => text.includes(w));
	});
}
