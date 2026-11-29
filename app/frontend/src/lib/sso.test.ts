import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn();
const apiPostAuth = vi.fn();
vi.mock('./api', () => ({
	apiFetch: (...a: unknown[]) => apiFetch(...a),
	apiPostAuth: (...a: unknown[]) => apiPostAuth(...a),
	apiError: async (_res: unknown, fallback: string) => new Error(fallback)
}));

import { providerAnswer, savePendingSso, startSso, takePendingSso } from './sso';

// Tests run in Node: a minimal sessionStorage and window.location for the browser side.
const store = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
	getItem: (k: string) => store.get(k) ?? null,
	setItem: (k: string, v: string) => void store.set(k, v),
	removeItem: (k: string) => void store.delete(k),
	clear: () => store.clear()
});
const assign = vi.fn();
vi.stubGlobal('window', { location: { assign } });

describe('pending sign-in', () => {
	beforeEach(() => sessionStorage.clear());

	it('is read once', () => {
		expect(savePendingSso({ flow: 'f', purpose: 'login', returnTo: '/tasks' })).toBe(true);
		expect(takePendingSso()).toEqual({ flow: 'f', purpose: 'login', returnTo: '/tasks' });
		expect(takePendingSso()).toBeNull();
	});

	it('ignores junk', () => {
		sessionStorage.setItem('noa.sso.pending', '{"flow":1}');
		expect(takePendingSso()).toBeNull();
		sessionStorage.setItem('noa.sso.pending', 'not json');
		expect(takePendingSso()).toBeNull();
	});
});

describe('providerAnswer', () => {
	it('passes the code and state on as the query string', () => {
		expect(providerAnswer('?code=abc&state=xyz&iss=https%3A%2F%2Fidp')).toEqual({
			query: 'code=abc&state=xyz&iss=https%3A%2F%2Fidp',
			error: null
		});
	});

	it('reports an error answer, and nothing for a bare visit', () => {
		expect(providerAnswer('?error=access_denied&state=x')?.error).toBe('access_denied');
		expect(providerAnswer('')).toBeNull();
	});
});

describe('startSso', () => {
	beforeEach(() => {
		sessionStorage.clear();
		apiFetch.mockReset();
		apiPostAuth.mockReset();
		assign.mockReset();
	});

	it('signs in through the public start route and keeps the flow for the way back', async () => {
		apiFetch.mockResolvedValue({ ok: true, json: async () => ({ url: 'https://idp/auth', flow: 'sealed' }) });
		await startSso('google', 'login', '/projects');
		expect(apiFetch).toHaveBeenCalledWith('/auth/oidc/google/start', { method: 'POST' });
		expect(assign).toHaveBeenCalledWith('https://idp/auth');
		expect(takePendingSso()).toEqual({ flow: 'sealed', purpose: 'login', returnTo: '/projects' });
	});

	it('links through the signed-in route', async () => {
		apiPostAuth.mockResolvedValue({ url: 'https://idp/auth', flow: 'sealed' });
		await startSso('corp sso', 'link', '/user/settings/security');
		expect(apiPostAuth).toHaveBeenCalledWith('/user/identities/corp%20sso/link', {});
		expect(takePendingSso()?.purpose).toBe('link');
	});

	it('does not leave the page when the server refuses', async () => {
		apiFetch.mockResolvedValue({ ok: false });
		await expect(startSso('nope', 'login', '/')).rejects.toThrow();
		expect(assign).not.toHaveBeenCalled();
	});
});
