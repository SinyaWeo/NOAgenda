import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Api from './api';
import type * as Network from './network.svelte';
import type * as Outbox from './outbox.svelte';

/** The rules that end a session in this browser: a sign-out made offline, and a server that cannot answer. */
const storage = new Map<string, string>();
const calls: string[] = [];
const keys: (string | null)[] = [];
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
	keys.length = 0;
	vi.stubGlobal('localStorage', {
		get length() {
			return storage.size;
		},
		key: (i: number) => [...storage.keys()][i] ?? null,
		getItem: (k: string) => storage.get(k) ?? null,
		setItem: (k: string, v: string) => void storage.set(k, v),
		removeItem: (k: string) => void storage.delete(k)
	});
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		const path = new URL(url).pathname;
		calls.push(path);
		keys.push(new Headers(init?.headers).get('Idempotency-Key'));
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

describe('a session that ended', () => {
	it('leaves no saved copies, also when the page was left before they were deleted', async () => {
		const names = new Set(['noa-data-1']);
		vi.stubGlobal('caches', {
			keys: async () => [...names],
			delete: async (name: string) => names.delete(name)
		});
		storage.set(QUEUE, '[]');
		answer = () => json(401, {});
		const { refreshCurrentUser } = await import('./auth.svelte');
		expect(await refreshCurrentUser()).toBeNull();
		expect([...names]).toEqual([]);
		expect(storage.has(QUEUE)).toBe(true);
	});

	it('...but they stay while the server cannot say so', async () => {
		const names = new Set(['noa-data-1']);
		vi.stubGlobal('caches', {
			keys: async () => [...names],
			delete: async (name: string) => names.delete(name)
		});
		answer = () => json(503, {});
		const { refreshCurrentUser } = await import('./auth.svelte');
		await refreshCurrentUser();
		expect([...names]).toEqual(['noa-data-1']);
	});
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

	it('gives up a refresh that does not answer in time, and its late answer changes nothing', async () => {
		vi.useFakeTimers();
		let finish: (res: Response) => void = () => undefined;
		answer = (path) =>
			path === '/auth/refresh' ? new Promise((r) => (finish = r)) : new Response(null, { status: 204 });
		void api.refreshAccessToken();
		const signOut = api.endServerSession();
		await vi.advanceTimersByTimeAsync(10_100);
		await signOut;
		expect(calls).toEqual(['/auth/refresh', '/auth/logout']);
		expect(api.signOutPending()).toBe(false);
		api.setToken('next'); // somebody else signs in
		finish(json(200, { access_token: 'late' }));
		await vi.advanceTimersByTimeAsync(100);
		expect(api.getToken()).toBe('next');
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

describe('a request that ends after its page signed out', () => {
	it('is not repeated for the next account, and leaves its session alone', async () => {
		api.setPageAccount(1);
		storage.set('access_token', tokenOf(1));
		let finish: (res: Response) => void = () => undefined;
		answer = () => new Promise((r) => (finish = r));
		const late = api.apiPostAuth('/ideas', { text: 'of A' });
		await vi.waitFor(() => expect(calls).toEqual(['/ideas']));
		api.setPageAccount(2);
		storage.set('access_token', tokenOf(2));
		finish(json(401, {}));
		await expect(late).rejects.toMatchObject({ status: 409 });
		expect(calls).toEqual(['/ideas']);
		expect(api.getToken()).toBe(tokenOf(2));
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

	it('nor is a page without a saved copy told more than that there is no connection', async () => {
		refreshAnswers(offline);
		const { errMessage } = await import('./errors');
		const failed: unknown = await api.apiGetAuth('/teams/1').catch((e: unknown) => e);
		expect(errMessage(failed)).toBe(errMessage(new TypeError('Failed to fetch')));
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

describe('a connection that is there but silent', () => {
	const never = () => new Promise<Response>(() => undefined);
	const SENDING = 'noa.outboxSending.1.';
	const sendingKeys = () => [...storage.keys()].filter((k) => k.startsWith(SENDING));
	const settled = async (work: Promise<unknown>, ms: number) => {
		let done = false;
		void work.then(
			() => (done = true),
			() => (done = true)
		);
		await vi.advanceTimersByTimeAsync(ms);
		return done;
	};
	let network: typeof Network;

	beforeEach(async () => {
		network = await import('./network.svelte');
		storage.set('access_token', 't');
		outbox.loadOutbox(1);
		vi.useFakeTimers();
	});

	it('ends a read after 10 seconds as if there was none, and later ones sooner', async () => {
		answer = never;
		const first = api.apiGetAuth('/tasks');
		expect(await settled(first, 9_900)).toBe(false);
		expect(await settled(first, 200)).toBe(true);
		await expect(first).rejects.toBeInstanceOf(TypeError);
		expect(network.network.online).toBe(false);
		expect(await settled(api.apiGetAuth('/tasks'), 3_100)).toBe(true);
	});

	it('also when an answer stops in the middle, but not while it is only slow', async () => {
		let part: (text: string) => void = () => undefined;
		answer = () =>
			new Response(
				new ReadableStream({ start: (c) => void (part = (x) => c.enqueue(new TextEncoder().encode(x))) })
			);
		const read = api.apiGetAuth('/tasks');
		expect(await settled(read, 9_000)).toBe(false);
		part('[');
		expect(await settled(read, 9_000)).toBe(false);
		expect(await settled(read, 1_100)).toBe(true);
		await expect(read).rejects.toBeInstanceOf(TypeError);
		expect(network.network.online).toBe(false);
	});

	it('never cuts off a change that cannot be repeated safely', async () => {
		answer = never;
		expect(await settled(api.apiPutAuth('/projects/1', { name: 'x' }), 120_000)).toBe(false);
	});

	it('does not ask twice to renew the session, and takes the late answer', async () => {
		let finish: (res: Response) => void = () => undefined;
		answer = () => new Promise((r) => (finish = r));
		const first = api.refreshAccessToken();
		expect(await settled(first, 10_100)).toBe(true);
		expect(await first).toBe('offline');
		const second = api.refreshAccessToken();
		await vi.advanceTimersByTimeAsync(3_100);
		expect(await second).toBe('offline');
		expect(calls.filter((c) => c === '/auth/refresh')).toHaveLength(1);
		finish(json(200, { access_token: 'late' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(api.getToken()).toBe('late');
		expect(network.network.online).toBe(true);
	});

	it('keeps a change on the device from the first moment, and queues it with the same key', async () => {
		answer = never;
		const write = outbox.apiWriteQueued('POST', '/tasks', { title: 'Train' });
		expect(sendingKeys()).toHaveLength(1);
		expect(outbox.unconfirmed()).toBe(1);
		expect(outbox.waitingOnDevice()).toBe(1);
		await vi.advanceTimersByTimeAsync(10_100);
		expect(outbox.isQueued(await write)).toBe(true);
		expect(sendingKeys()).toEqual([]);
		expect(outbox.outbox.entries).toMatchObject([{ id: keys[0], body: { title: 'Train' } }]);
	});

	it('does not let a later change to the same item overtake one without an answer', async () => {
		const sent: unknown[] = [];
		let silent = true;
		vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
			sent.push(JSON.parse(String(init.body)));
			return silent ? never() : json(200, {});
		});
		const tick = outbox.apiWriteQueued('PUT', '/ideas/1', { done: true });
		await vi.advanceTimersByTimeAsync(3_000);
		silent = false; // the next request would get through
		const untick = outbox.apiWriteQueued('PUT', '/ideas/1', { done: false });
		const other = outbox.apiWriteQueued('PUT', '/ideas/2', { done: true });
		await vi.advanceTimersByTimeAsync(100);
		await other; // another item does not wait
		await vi.advanceTimersByTimeAsync(10_000);
		await Promise.all([tick, untick]);
		await outbox.flushOutbox();
		expect(sent).toEqual([{ done: true }, { done: true }, { done: true }, { done: false }]);
		expect(outbox.outbox.entries).toEqual([]);
	});

	it('keeps nothing of a change whose session ends while its author is signing out', async () => {
		storage.set(PENDING, '1');
		answer = (path) => (path === '/ideas' ? json(401, {}) : new Response(null, { status: 502 }));
		const write = outbox.apiWriteQueued('POST', '/ideas', { text: 'of A' });
		expect(await settled(write, 20_000)).toBe(false);
		expect([...storage.values()].join()).not.toContain('of A');
	});

	it('works on plain http, where browsers have neither locks nor randomUUID', async () => {
		vi.stubGlobal('navigator', {});
		vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
		answer = () => json(201, { id: 5 });
		await expect(outbox.apiWriteQueued('POST', '/tasks', { title: 'A' })).resolves.toEqual({ id: 5 });
		answer = never;
		const write = outbox.apiWriteQueued('POST', '/ideas', { text: 'of A' });
		await vi.advanceTimersByTimeAsync(1_000);
		outbox.forgetSending(); // signed out
		await (await import('./offline-cache')).clearOfflineData();
		outbox.loadOutbox(null);
		expect(await settled(write, 20_000)).toBe(false);
		expect([...storage.values()].join()).not.toContain('of A');
	});

	it('puts a change that waited for an answer before the later ones', async () => {
		answer = never;
		const first = outbox.apiWriteQueued('PATCH', '/tasks/1/checklist/1', { done: true });
		await vi.advanceTimersByTimeAsync(4_000);
		network.markOffline(); // something else found out meanwhile
		answer = offline;
		await outbox.apiWriteQueued('PATCH', '/tasks/1/checklist/2', { done: false });
		await vi.advanceTimersByTimeAsync(10_000);
		await first;
		expect(outbox.outbox.entries.map((e) => e.body)).toEqual([{ done: true }, { done: false }]);
	});

	it('asks again with the same key when an answer breaks off in the middle', async () => {
		answer = () => new Response(new ReadableStream({ start: (c) => c.error(new TypeError('cut off')) }));
		const queued = await outbox.apiWriteQueued('POST', '/tasks', { title: 'Train' });
		expect(outbox.isQueued(queued)).toBe(true);
		expect(outbox.outbox.entries.map((e) => e.id)).toEqual(keys);
	});

	it('keeps a change when the session turns out to have ended', async () => {
		answer = () => json(401, {});
		expect(outbox.isQueued(await outbox.apiWriteQueued('POST', '/tasks', { title: 'Train' }))).toBe(true);
		expect(api.getToken()).toBeNull();
		expect(outbox.waitingOnDevice()).toBe(1);
		expect(JSON.parse(storage.get(QUEUE) ?? '[]')).toMatchObject([{ body: { title: 'Train' } }]);
	});

	it('...also when the page is signed out by then, but only for its own account', async () => {
		answer = never;
		const write = outbox.apiWriteQueued('POST', '/tasks', { title: 'of A' });
		await vi.advanceTimersByTimeAsync(1_000);
		outbox.loadOutbox(null); // the session ended in another window
		await vi.advanceTimersByTimeAsync(10_000);
		expect(outbox.isQueued(await write)).toBe(true);
		expect(storage.get(QUEUE)).toContain('of A');
		expect(outbox.outbox.entries).toEqual([]);
	});

	it('never saves a change as the next account', async () => {
		answer = never;
		const write = outbox.apiWriteQueued('POST', '/ideas', { text: 'of A' });
		await vi.advanceTimersByTimeAsync(1_000);
		await (await import('./offline-cache')).clearOfflineData(); // signed out
		outbox.loadOutbox(2);
		expect(outbox.unconfirmed()).toBe(0);
		expect(await settled(write, 20_000)).toBe(false); // nobody is left to tell
		expect([...storage.values()].join()).not.toContain('of A');
		expect(calls).toEqual(['/ideas']);
	});

	it('leaves nothing behind once a change is saved or refused', async () => {
		answer = () => json(201, { id: 5 });
		await expect(outbox.apiWriteQueued('POST', '/tasks', { title: 'A' })).resolves.toEqual({ id: 5 });
		answer = () => json(400, { message: 'no' });
		await expect(outbox.apiWriteQueued('POST', '/tasks', { title: 'B' })).rejects.toMatchObject({
			status: 400
		});
		outbox.prepareWrite('POST', '/tasks', { title: 'C' }).drop();
		expect([...storage.keys()].filter((k) => k.startsWith('noa.outbox'))).toEqual([]);
	});

	it('what a closed window was sending is sent later, in order and with its key', async () => {
		vi.useRealTimers();
		const entry = (id: string, createdAt: number) =>
			JSON.stringify({ id, method: 'POST', path: '/tasks', body: { title: id }, createdAt });
		storage.set(`${SENDING}second`, entry('second', 2));
		storage.set(`${SENDING}first`, entry('first', 1));
		storage.set('noa.outboxSending.2.other', entry('other', 1));
		answer = () => json(201, { id: 5 });
		outbox.loadOutbox(1);
		await vi.waitFor(() => expect(keys).toEqual(['first', 'second']));
		await vi.waitFor(() =>
			expect([...storage.keys()].filter((k) => k.startsWith('noa.outbox'))).toEqual([
				'noa.outboxSending.2.other'
			])
		);
	});

	it('but not what this window is still sending', async () => {
		answer = never;
		void outbox.apiWriteQueued('POST', '/tasks', { title: 'Train' });
		await vi.advanceTimersByTimeAsync(0);
		outbox.loadOutbox(1); // the account was read again
		await vi.advanceTimersByTimeAsync(100);
		expect(sendingKeys()).toHaveLength(1);
		expect(outbox.outbox.entries).toEqual([]);
	});
});

describe('a server that cannot answer right now', () => {
	it('is named as such, also when only the proxy answers', async () => {
		const text = async (status: number, body: string) =>
			(await api.apiError(new Response(body, { status }))).message;
		expect(await text(502, '<html>Bad Gateway</html>')).toMatch(/not available/);
		expect(
			await text(507, '{"message":"The server has no room left to save this. Tell its administrator."}')
		).toMatch(/no room left/);
		expect(await text(503, '{"message":"The server is restarting. Try again in a moment."}')).toMatch(
			/restarting/
		);
		expect(await text(500, '{"message":"Internal server error"}')).toMatch(/on our side/);
	});
});
