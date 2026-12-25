import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Network from './network.svelte';

/** When the app notices that it can reach the server again. */
let network: typeof Network;
let asked: number[];
let reachable: boolean;
let browser: EventTarget;
let stop: () => void;
const back = vi.fn();
const start = Date.now();

beforeEach(async () => {
	vi.useFakeTimers({ now: start });
	asked = [];
	reachable = false;
	back.mockReset();
	browser = new EventTarget();
	vi.resetModules();
	network = await import('./network.svelte');
	vi.stubGlobal('window', browser); // only now: with a window, the modules expect a whole page
	vi.stubGlobal('navigator', { onLine: true });
	vi.stubGlobal('fetch', async () => {
		asked.push(Date.now() - start);
		if (!reachable) throw new TypeError('Failed to fetch');
		return new Response('{}');
	});
	stop = network.watchNetwork(back);
});
afterEach(() => {
	stop();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('coming back online', () => {
	it('asks again soon when the first request still fails', async () => {
		browser.dispatchEvent(new Event('offline'));
		browser.dispatchEvent(new Event('online'));
		await vi.advanceTimersByTimeAsync(100);
		expect(network.network.online).toBe(false);
		reachable = true;
		await vi.advanceTimersByTimeAsync(500);
		expect(network.network.online).toBe(true);
		expect(back).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(120_000);
		expect(asked).toHaveLength(2); // and then no more
	});

	it('asks less often when that does not help', async () => {
		browser.dispatchEvent(new Event('offline'));
		browser.dispatchEvent(new Event('online'));
		await vi.advanceTimersByTimeAsync(80_000);
		expect(asked).toEqual([0, 500, 1_500, 3_500, 7_500, 15_500, 45_500, 75_500]);
	});

	it('asks every 30 seconds when only a request failed', async () => {
		network.markOffline();
		await vi.advanceTimersByTimeAsync(65_000);
		expect(asked).toEqual([30_000, 60_000]);
	});
});
