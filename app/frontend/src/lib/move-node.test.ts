import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({ apiGetAuth: vi.fn(), apiPatchAuth: vi.fn(), apiPutAuth: vi.fn() }));
vi.mock('./confirm.svelte', () => ({ confirmDialog: vi.fn() }));
vi.mock('./toast.svelte', () => ({ showToast: vi.fn() }));

import { apiGetAuth, apiPatchAuth, apiPutAuth } from './api';
import { confirmDialog } from './confirm.svelte';
import { moveByDrop } from './move-node';
import { showToast } from './toast.svelte';
import type { Node } from './types';

const task = { id: 5, type: 'task', title: 'Rent', parentId: 1, bucketId: 9 } as Node;
const target = { id: 2, type: 'project', name: 'Shared' } as Node;
const reload = vi.fn(async () => undefined);

beforeEach(() => vi.resetAllMocks());
const changes = (opens: boolean, closes: boolean) =>
	vi.mocked(apiGetAuth).mockResolvedValue({ opens, closes });

describe('moveByDrop', () => {
	it('moves without a question when nobody gains or loses the item, and can be undone', async () => {
		changes(false, false);
		expect(await moveByDrop(task, target, reload)).toBe(true);
		expect(apiGetAuth).toHaveBeenCalledWith('/nodes/5/move-check?parentId=2');
		expect(confirmDialog).not.toHaveBeenCalled();
		expect(apiPatchAuth).toHaveBeenCalledWith('/nodes/5/move', { parentId: 2 });

		const undo = vi.mocked(showToast).mock.calls[0][3];
		await undo?.run();
		expect(apiPatchAuth).toHaveBeenLastCalledWith('/nodes/5/move', { parentId: 1 });
		expect(apiPutAuth).toHaveBeenCalledWith('/tasks/5', { bucketId: 9 });
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it('asks when the move opens or closes the item, naming both; declined means not moved', async () => {
		vi.mocked(confirmDialog).mockResolvedValue(false);
		for (const [opens, closes] of [
			[true, false],
			[false, true],
			[true, true]
		]) {
			changes(opens, closes);
			expect(await moveByDrop(task, target, reload)).toBe(false);
		}
		const questions = vi.mocked(confirmDialog).mock.calls.map(([q]) => q);
		expect(new Set(questions).size).toBe(3);
		for (const q of questions) expect(q).toContain('“Rent” to “Shared”');
		expect(apiPatchAuth).not.toHaveBeenCalled();
	});

	it('a refused move says so and is not reported as done', async () => {
		vi.mocked(apiGetAuth).mockRejectedValue(new Error('no'));
		expect(await moveByDrop(task, target, reload)).toBe(false);
		expect(showToast).toHaveBeenCalledTimes(1);
		expect(vi.mocked(showToast).mock.calls[0][1]).toBe('error');
	});
});
