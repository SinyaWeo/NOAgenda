import { describe, expect, it } from 'vitest';
import { findUsers, possibleOwners } from './admin-users';
import type { User } from './types';

const user = (id: number, over: Partial<User> = {}): User =>
	({ id, username: `u${id}`, email: `u${id}@example.com`, isEmailConfirmed: true, ...over }) as User;

describe('findUsers', () => {
	const users = [
		user(1, { username: 'jiri', name: 'Jiří Novák' }),
		user(2, { username: 'eva', email: 'eva@novak.example' }),
		user(3, { username: 'bob' })
	];
	const ids = (query: string) => findUsers(users, query).map((u) => u.id);

	it('finds by username, name and email, whatever the case and accents', () => {
		expect(ids('NOVAK')).toEqual([1, 2]);
		expect(ids('jirí nov')).toEqual([1]);
		expect(ids('bob')).toEqual([3]);
		expect(ids('nobody')).toEqual([]);
	});

	it('an empty search keeps everybody', () => {
		expect(ids('  ')).toEqual([1, 2, 3]);
	});
});

describe('possibleOwners', () => {
	it('leaves out the current owner, locked accounts and accounts nobody uses yet', () => {
		const users = [
			user(1),
			user(2, { isLocked: true }),
			user(3, { invitedAt: '2026-12-01T00:00:00Z', isEmailConfirmed: false }),
			user(4, { invitedAt: '2026-12-01T00:00:00Z' }),
			user(5, { isEmailConfirmed: false }),
			user(6, { isEmailConfirmed: false, confirmBy: '2026-12-08T00:00:00Z' })
		];
		expect(possibleOwners(users, 1).map((u) => u.id)).toEqual([4, 5]);
	});
});
