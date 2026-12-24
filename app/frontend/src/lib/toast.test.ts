import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissToast, holdToasts, releaseToasts, showToast, toasts } from './toast.svelte';

const shown = () => toasts.map((t) => t.message);

describe('toasts', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => {
		for (const { id } of [...toasts]) dismissToast(id);
		vi.useRealTimers();
	});

	it('takes a success away after a moment, later when it has a button', () => {
		showToast('Saved');
		showToast('Moved', 'success', undefined, { label: 'Undo', run: () => {} });
		vi.advanceTimersByTime(3000);
		expect(shown()).toEqual(['Moved']);
		vi.advanceTimersByTime(5000);
		expect(shown()).toEqual([]);
	});

	it('keeps an error until it is closed', () => {
		const id = showToast('It failed', 'error');
		vi.advanceTimersByTime(60 * 60 * 1000);
		expect(shown()).toEqual(['It failed']);
		dismissToast(id);
		expect(shown()).toEqual([]);
	});

	it('shows the same message once', () => {
		showToast('It failed', 'error');
		showToast('Saved');
		showToast('It failed', 'error');
		expect(shown()).toEqual(['Saved', 'It failed']);
	});

	it('makes room for new ones: the oldest goes', () => {
		for (let n = 1; n <= 7; n++) showToast(`Error ${n}`, 'error');
		expect(shown()).toEqual(['Error 3', 'Error 4', 'Error 5', 'Error 6', 'Error 7']);
	});

	it('takes none away while somebody points at one, then gives each its whole time again', () => {
		showToast('Saved');
		vi.advanceTimersByTime(2900);
		holdToasts();
		showToast('Added');
		vi.advanceTimersByTime(60_000);
		expect(shown()).toEqual(['Saved', 'Added']);
		releaseToasts();
		vi.advanceTimersByTime(2900);
		expect(shown()).toEqual(['Saved', 'Added']);
		vi.advanceTimersByTime(100);
		expect(shown()).toEqual([]);
	});

	it('goes on by itself after the last one was closed while being pointed at', () => {
		const id = showToast('Saved');
		holdToasts();
		dismissToast(id); // no "pointer left" follows for something that is gone
		showToast('Added');
		vi.advanceTimersByTime(3000);
		expect(shown()).toEqual([]);
	});
});
