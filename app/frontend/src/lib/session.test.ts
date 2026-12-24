import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Api from './api';
import type * as Outbox from './outbox.svelte';

/** The rules that end a session in this browser: a sign-out made offline, and a server that cannot answer. */
const storage = new Map<string, string>();
const calls: string[] = [];
let answer: (path: string) => Response | Promise<Response>;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const offline = () => Promise.reject(new TypeError('Failed to fetch'));
const tokenOf = (sub: number) => `h.${btoa(JSON.stringify({ sub }))}.s`;
const PENDING = 'noa.signOutPending';
const QUEUE = 'noa.outbox.1';

let api: typeof Api;
let outbox: typeof Outbox;

beforeEach(async () => {
	storage.clear();
	calls.length = 0;
	vi.stubGlobal('localStorage', {
		get length() {
			return storage.size;
		},
		key: (i: number) => [...storage.keys()][i] ?? null,
		getItem: (k: string) => storage.get(k) ?? null,
		setItem: (k: string, v: string) => void storage.set(k, v),
		removeItem: (k: string) => void storage.delete(k)
	});
	vi.stubGlobal('fetch', async (url: string) => {
		const path = new URL(url).pathname;
		calls.push(path);
		return answer(path);
	});
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
	vi.resetModules(); // api.ts remembers recent refresh failures
	api = await import('./api');
	outbox = await import('./outbox.svelte');
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('signing out', () => {
	it('is finished at once with a connection', async () => {
		answer = () => new Response(null, { status: 204 });
		await api.endServerSession();
		expect(calls).toEqual(['/auth/logout']);
		expect(api.signOutPending()).toBe(false);
	});

	it('offline is remembered: the session is not opened again, and ended once the server answers', async () => {
		answer = offline;
		await api.endServerSession();
		expect(api.signOutPending()).toBe(true);
		answer = (path) =>
			path === '/auth/logout' ? new Response(null, { status: 502 }) : json(200, { access_token: 'x' });
		expect(await api.refreshAccessToken()).toBe('rejected');
		expect(api.signOutPending()).toBe(true); // the server has not confirmed it
		answer = () => new Response(null, { status: 204 });
		expect(await api.refreshAccessToken()).toBe('rejected');
		expect(api.signOutPending()).toBe(false);
		expect(calls).not.toContain('/auth/refresh');
	});

	it('wins over a refresh that is under way', async () => {
		let finish: (res: Response) => void = () => undefined;
		answer = (path) =>
			path === '/auth/refresh' ? new Promise((r) => (finish = r)) : new Response(null, { status: 204 });
		const refresh = api.refreshAccessToken();
		const signOut = api.endServerSession();
		finish(json(200, { access_token: 'new' }));
		expect(await refresh).toBe('rejected');
		await signOut;
		expect(api.getToken()).toBeNull();
		expect(calls).toEqual(['/auth/refresh', '/auth/logout']);
	});

	it('signing in again clears it', () => {
		storage.set(PENDING, '1');
		api.setToken('t');
		expect(api.signOutPending()).toBe(false);
	});
});

describe('the account of a request', () => {
	it('is the one on the screen, or nothing is sent', async () => {
		answer = () => json(200, []);
		api.setPageAccount(1);
		storage.set('access_token', tokenOf(1));
		await expect(api.apiGetAuth('/tasks')).resolves.toEqual([]);
		storage.set('access_token', tokenOf(2)); // another window signed in as someone else
		await expect(api.apiPostAuth('/tasks', {})).rejects.toMatchObject({ status: 409 });
		expect(calls).toEqual(['/tasks']);
	});
});

describe('a refresh the server cannot answer', () => {
	beforeEach(() => storage.set('access_token', 'expired'));
	const refreshAnswers = (res: () => Response | Promise<Response>) => {
		answer = (path) => (path === '/auth/refresh' ? res() : json(401, {}));
	};

	it.each([429, 500, 502, 503])('%i does not end the session', async (status) => {
		refreshAnswers(() => new Response(null, { status }));
		await expect(api.apiGetAuth('/tasks')).rejects.toMatchObject({ status: 503 });
		expect(api.getToken()).toBe('expired');
	});

	it('nor does a page of someone else (hotel Wi-Fi)', async () => {
		refreshAnswers(() => new Response('<html>Welcome</html>', { status: 200 }));
		expect((await api.apiFetchAuth('/tasks')).status).toBe(503);
	});

	it('without a connection a change fails as offline, so it can wait', async () => {
		refreshAnswers(offline);
		await expect(api.apiPostAuth('/tasks', {})).rejects.toMatchObject({ status: 0 });
		expect(api.getToken()).toBe('expired');
	});

	it('a 401 does end it', async () => {
		refreshAnswers(() => json(401, {}));
		await expect(api.apiGetAuth('/tasks')).rejects.toMatchObject({ status: 401 });
		expect(api.getToken()).toBeNull();
	});
});

describe('changes waiting to be sent', () => {
	const entry = { id: 'k1', method: 'POST', path: '/tasks', body: { title: 'Train' }, createdAt: 1 };
	beforeEach(() => {
		storage.set('access_token', 't');
		storage.set(QUEUE, JSON.stringify([entry]));
		outbox.loadOutbox(1);
	});

	it('wait while 2FA has to be set up first, and are sent after it', async () => {
		answer = () => json(403, { code: 'MFA_ENROLLMENT_REQUIRED' });
		await outbox.flushOutbox();
		expect(storage.has(QUEUE)).toBe(true);
		answer = () => json(201, { id: 5 });
		await outbox.flushOutbox();
		expect(storage.has(QUEUE)).toBe(false);
	});

	it('are reported as lost when the browser has no room for them', async () => {
		answer = offline;
		const setItem = localStorage.setItem;
		localStorage.setItem = () => {
			throw new DOMException('full', 'QuotaExceededError');
		};
		await expect(outbox.apiWriteQueued('POST', '/tasks', { title: 'Bus' })).rejects.toMatchObject({
			status: 0
		});
		localStorage.setItem = setItem;
		expect(outbox.outbox.entries).toEqual([entry]);
	});

	it('leave their text behind when the server refuses them', async () => {
		answer = () => json(404, {});
		await outbox.flushOutbox();
		expect(storage.has(QUEUE)).toBe(false);
		outbox.loadOutbox(1); // after a reload
		expect(outbox.outbox.refused).toEqual(['Train']);
		outbox.dismissRefused();
		expect([...storage.keys()].filter((k) => k.startsWith('noa.outbox'))).toEqual([]);
	});

	it('stay after the session ended, and the sign-in page can count them', async () => {
		answer = () => json(401, {});
		await expect(api.apiGetAuth('/tasks')).rejects.toMatchObject({ status: 401 });
		expect(api.getToken()).toBeNull();
		expect(outbox.waitingOnDevice()).toBe(1);
	});

	it('are never sent as another account', async () => {
		api.setPageAccount(1);
		storage.set('access_token', tokenOf(2));
		await expect(outbox.flushOutbox()).resolves.toBe(0);
		expect(calls).toEqual([]);
		expect(storage.has(QUEUE)).toBe(true);
	});

	it('are sent again by themselves when the server was only busy', async () => {
		vi.useFakeTimers();
		answer = () => new Response(null, { status: 503 });
		await outbox.flushOutbox();
		expect(outbox.outbox.stuck).toBe(true);
		expect(storage.has(QUEUE)).toBe(true);
		answer = () => json(201, { id: 5 });
		await vi.advanceTimersByTimeAsync(30_000);
		expect(storage.has(QUEUE)).toBe(false);
		expect(outbox.outbox.stuck).toBe(false);
	});
});
