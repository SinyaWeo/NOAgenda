import { beforeEach, describe, expect, it, vi } from 'vitest';

type Navigation = {
	cancel: () => void;
	willUnload: boolean;
	from: { url: URL } | null;
	to: { url: URL } | null;
};
const h = vi.hoisted(() => ({
	mounts: [] as (() => () => void)[],
	session: { status: 'authenticated' },
	navigate: undefined as undefined | ((n: unknown) => void),
	goto: vi.fn(() => Promise.resolve()),
	confirm: vi.fn(() => Promise.resolve(true))
}));
vi.mock('svelte', async (original) => ({
	...(await original<object>()),
	onMount: (f: () => () => void) => h.mounts.push(f)
}));
vi.mock('$app/navigation', () => ({
	beforeNavigate: (f: (n: unknown) => void) => (h.navigate = f),
	goto: h.goto
}));
vi.mock('./auth.svelte', () => ({ authSession: h.session }));
vi.mock('./confirm.svelte', () => ({ confirmDialog: h.confirm }));

import { askBeforeLeaving, mayLeave } from './leave-guard.svelte';

const at = (path: string) => ({ url: new URL(path, 'https://noa.example') });
const go = (over: Partial<Navigation> = {}) => {
	const n = { cancel: vi.fn(), willUnload: false, from: at('/a'), to: at('/b'), ...over };
	h.navigate?.(n);
	return n;
};

describe('askBeforeLeaving', () => {
	let question: string | null;
	let unmount: () => void;
	beforeEach(() => {
		vi.clearAllMocks();
		h.mounts.length = 0;
		question = 'Lose it?';
		askBeforeLeaving(() => question);
		unmount = h.mounts[0]();
		return () => unmount();
	});

	it('stops a link, and follows it once the user agrees', async () => {
		h.confirm.mockResolvedValueOnce(true);
		expect(go().cancel).toHaveBeenCalled();
		await vi.waitFor(() => expect(h.goto).toHaveBeenCalledWith('https://noa.example/b'));
	});
	it('stays when the user does not agree', async () => {
		h.confirm.mockResolvedValueOnce(false);
		expect(go().cancel).toHaveBeenCalled();
		await vi.waitFor(() => expect(h.confirm).toHaveBeenCalled());
		await Promise.resolve();
		expect(h.goto).not.toHaveBeenCalled();
	});
	it('leaves a closing tab to the browser, and the same page alone', () => {
		expect(go({ willUnload: true, to: null }).cancel).toHaveBeenCalled();
		expect(go({ to: at('/a?tab=2') }).cancel).not.toHaveBeenCalled();
		expect(h.confirm).not.toHaveBeenCalled();
	});
	it('does not hold up the way to the sign-in page once the session has ended', () => {
		h.session.status = 'unauthenticated';
		expect(go({ to: at('/user/login') }).cancel).not.toHaveBeenCalled();
		h.session.status = 'authenticated';
	});
	it('asks nothing when nothing would be lost, or the component is gone', async () => {
		question = null;
		expect(go().cancel).not.toHaveBeenCalled();
		expect(await mayLeave()).toBe(true);
		question = 'Lose it?';
		h.confirm.mockResolvedValueOnce(false);
		expect(await mayLeave()).toBe(false);
		unmount();
		expect(await mayLeave()).toBe(true);
	});
});
