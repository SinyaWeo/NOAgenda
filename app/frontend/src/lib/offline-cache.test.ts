import { beforeEach, describe, expect, it, vi } from 'vitest';

// Tests run in Node: a minimal Cache Storage, localStorage and location.
class MemoryCache {
	entries = new Map<string, Response>();
	async put(key: string, res: Response) {
		this.entries.delete(key); // like the real one: a replaced entry moves to the end
		this.entries.set(key, res);
	}
	async match(key: string) {
		return this.entries.get(key)?.clone();
	}
	async keys() {
		return [...this.entries.keys()].map((url) => ({ url }));
	}
	async delete(request: { url: string }) {
		return this.entries.delete(request.url);
	}
}
const stores = new Map<string, MemoryCache>();
vi.stubGlobal('caches', {
	open: async (name: string) => {
		if (!stores.has(name)) stores.set(name, new MemoryCache());
		return stores.get(name);
	},
	keys: async () => [...stores.keys()],
	delete: async (name: string) => stores.delete(name)
});
const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
	get length() {
		return storage.size;
	},
	key: (i: number) => [...storage.keys()][i] ?? null,
	getItem: (k: string) => storage.get(k) ?? null,
	setItem: (k: string, v: string) => void storage.set(k, v),
	removeItem: (k: string) => void storage.delete(k)
});
vi.stubGlobal('location', { origin: 'https://app.example' });

const { MAX_ENTRIES, cacheGet, cachePut, clearOfflineData, isCacheablePath, lastCacheUser, setCacheUser } =
	await import('./offline-cache');

describe('isCacheablePath', () => {
	it('keeps everyday reads', () => {
		expect(isCacheablePath('/users/me')).toBe(true);
		expect(isCacheablePath('/tasks?inbox=true&excludeDone=true')).toBe(true);
		expect(isCacheablePath('/projects/12')).toBe(true);
		expect(isCacheablePath('/ideas')).toBe(true);
		expect(isCacheablePath('/projects/12/buckets')).toBe(true);
		expect(isCacheablePath('/tasks/3/checklist')).toBe(true);
		expect(isCacheablePath('/nodes/12/tree')).toBe(true);
		expect(isCacheablePath('/nodes/12/documents')).toBe(true);
		expect(isCacheablePath('/ideas/12/documents/3')).toBe(true);
	});

	it('never keeps who has access, or a sub-route that is not listed', () => {
		for (const p of [
			'/projects/12/users',
			'/projects/12/teams',
			'/projects/12/anything-new',
			'/team-members',
			'/team-members?teamId=3',
			'/teams/3',
			'/teams/3/projects',
			'/teams/assignable-users?nodeId=12',
			'/share-links/node/12',
			'/attachments/5/download',
			'/ideas/trash',
			'/documents/trash',
			'/nodes/12/documents/trash',
			'/nodes/12/documents/3/history',
			'/tasks/3/'
		])
			expect(isCacheablePath(p), p).toBe(false);
	});

	it('never keeps security, admin or secret-bearing endpoints', () => {
		for (const p of [
			'/admin/users',
			'/user/sessions',
			'/user/mfa',
			'/tokens',
			'/webhooks',
			'/share-links',
			'/calendar-feeds',
			'/auth/refresh',
			'/users?q=al',
			'/tasksfoo',
			'https://evil.example/tasks'
		])
			expect(isCacheablePath(p), p).toBe(false);
	});
});

describe('saved copies', () => {
	beforeEach(async () => {
		await clearOfflineData();
	});

	it('are kept per user and read back', async () => {
		await setCacheUser(1);
		await cachePut('/tasks', [{ id: 1 }]);
		expect((await cacheGet<unknown[]>('/tasks'))?.body).toEqual([{ id: 1 }]);
		expect(await cacheGet('/tasks', 2)).toBeNull();
		expect(lastCacheUser()).toBe(1);
	});

	it('are not written for paths outside the list', async () => {
		await setCacheUser(1);
		await cachePut('/user/sessions', [{ ip: '1.2.3.4' }]);
		expect(await cacheGet('/user/sessions')).toBeNull();
	});

	it('drop the oldest beyond the limit', async () => {
		await setCacheUser(1);
		for (let i = 0; i <= MAX_ENTRIES; i++) await cachePut(`/tasks/${i}`, { id: i });
		expect(await cacheGet('/tasks/0')).toBeNull();
		expect((await cacheGet<{ id: number }>(`/tasks/${MAX_ENTRIES}`))?.body.id).toBe(MAX_ENTRIES);
	});

	it('keep the account itself, without which the app cannot start offline', async () => {
		await setCacheUser(1);
		await cachePut('/users/me', { id: 1 });
		for (let i = 0; i <= MAX_ENTRIES; i++) await cachePut(`/tasks/${i}`, { id: i });
		expect((await cacheGet<{ id: number }>('/users/me'))?.body.id).toBe(1);
	});

	it('are kept for the new account at once after a switch', async () => {
		await setCacheUser(1);
		await setCacheUser(2);
		await cachePut('/tasks', [{ id: 2 }]);
		expect(await cacheGet('/tasks', 2)).not.toBeNull();
	});

	it('of others are deleted also when it is not known who was here last', async () => {
		await setCacheUser(1);
		await cachePut('/tasks', [{ id: 1 }]);
		storage.set('noa.outbox.1', '[]');
		storage.set('noa.outbox.2', '[]');
		storage.set('noa.outboxSending.1.k', '{}');
		storage.set('noa.outboxSending.2.k', '{}');
		storage.delete('noa.lastUserId');
		await setCacheUser(2);
		expect(await cacheGet('/tasks', 1)).toBeNull();
		expect([...storage.keys()].filter((k) => k.startsWith('noa.outbox'))).toEqual([
			'noa.outbox.2',
			'noa.outboxSending.2.k'
		]);
	});

	it('are deleted when a session ends by itself, but not the changes waiting to be sent', async () => {
		await setCacheUser(1);
		await cachePut('/tasks', []);
		storage.set('noa.outbox.1', '[]');
		await clearOfflineData({ keepQueue: true });
		expect(await cacheGet('/tasks', 1)).toBeNull();
		expect(storage.has('noa.outbox.1')).toBe(true);
		await clearOfflineData();
		expect(storage.has('noa.outbox.1')).toBe(false);
	});

	it('are deleted when another account signs in', async () => {
		await setCacheUser(1);
		await cachePut('/tasks', [{ id: 1 }]);
		storage.set('noa.outbox.1', '[]');
		await setCacheUser(2);
		expect(await cacheGet('/tasks', 1)).toBeNull();
		expect(storage.has('noa.outbox.1')).toBe(false);
		expect(lastCacheUser()).toBe(2);
	});

	it('are all deleted at sign-out', async () => {
		await setCacheUser(1);
		await cachePut('/tasks', []);
		await clearOfflineData();
		expect([...stores.keys()].filter((k) => k.startsWith('noa-data-'))).toEqual([]);
		expect(lastCacheUser()).toBeNull();
	});
});
