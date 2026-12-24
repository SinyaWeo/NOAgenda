import { beforeEach, describe, expect, it, vi } from 'vitest';

const showToast = vi.fn();
vi.mock('#lib/toast.svelte.js', () => ({ showToast: (...a: unknown[]) => showToast(...a) }));
vi.mock('#lib/i18n/index.js', () => ({
	t: (key: string, params?: Record<string, unknown>) => `${key}:${params?.date ?? ''}`,
	fmt: { date: (d: string) => `D(${d})`, day: (d: string) => `D(${d})` }
}));

import { announceRecurrence, cycleOf, statusFields } from './recurrence';
import type { Task } from './types';

const reopened = (over: Partial<Task> = {}) =>
	({ id: 1, status: 'open', repeatAfter: 7, dueDate: '2026-03-17T09:00:00Z', ...over }) as Task;

describe('announceRecurrence', () => {
	beforeEach(() => showToast.mockClear());

	it('says when a repeating task was completed and reopened, and tells the caller to skip its own message', () => {
		expect(announceRecurrence('done', 'open', reopened())).toBe(true);
		expect(showToast).toHaveBeenCalledWith('tasks.repeat.nextCycle:D(2026-03-17T09:00:00Z)', 'success', 5000);
	});

	it('says so when a repeating task was done for good (its series has ended)', () => {
		expect(announceRecurrence('done', 'open', reopened({ status: 'done' }))).toBe(true);
		expect(showToast).toHaveBeenCalledWith('tasks.repeat.finished:', 'success', 5000);
	});

	it('stays silent when the task really is done (it does not repeat)', () => {
		expect(announceRecurrence('done', 'open', reopened({ status: 'done', repeatAfter: null }))).toBe(false);
		expect(showToast).not.toHaveBeenCalled();
	});

	it('stays silent for any other status change', () => {
		expect(announceRecurrence('in_progress', 'open', reopened())).toBe(false);
		expect(showToast).not.toHaveBeenCalled();
	});

	it('stays silent when it was already done before', () => {
		expect(announceRecurrence('done', 'done', reopened())).toBe(false);
	});

	it('stays silent for a non-repeating task or one without a due date to announce', () => {
		expect(announceRecurrence('done', 'open', reopened({ repeatAfter: null }))).toBe(false);
		expect(announceRecurrence('done', 'open', reopened({ dueDate: null }))).toBe(false);
		expect(showToast).not.toHaveBeenCalled();
	});
});

describe('statusFields', () => {
	const repeating = { repeatAfter: 1, dueDate: '2027-05-10T10:00:00.000Z' };
	it('completing a repeating task names the cycle, also one without a due date', () => {
		expect(statusFields(repeating, 'done')).toEqual({ status: 'done', cycleDue: repeating.dueDate });
		expect(statusFields({ repeatAfter: 1 }, 'done')).toEqual({ status: 'done', cycleDue: null });
	});
	it('anything else is just the status', () => {
		expect(statusFields(repeating, 'open')).toEqual({ status: 'open' });
		expect(statusFields({ dueDate: repeating.dueDate }, 'done')).toEqual({ status: 'done' });
		expect(statusFields(undefined, 'done')).toEqual({ status: 'done' });
		expect(cycleOf(repeating, undefined)).toEqual({});
	});
});
