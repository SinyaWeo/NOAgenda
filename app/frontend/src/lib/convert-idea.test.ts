import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('./api', () => ({ apiPostAuth: vi.fn() }));
vi.mock('./toast.svelte', () => ({ showToast: vi.fn() }));

import { goto } from '$app/navigation';
import { apiPostAuth } from './api';
import { convertIdea } from './convert-idea';
import { showToast } from './toast.svelte';

beforeEach(() => vi.resetAllMocks());

it('says where the result is: the toast opens the new task or project', async () => {
	vi.mocked(apiPostAuth).mockResolvedValue({ type: 'project', id: 7 });
	expect(await convertIdea(1, 'project')).toEqual({ type: 'project', id: 7 });
	await vi.mocked(showToast).mock.calls[0][3]?.run();
	expect(goto).toHaveBeenCalledWith('/projects/7');
});

it('a second click while the first is being answered sends nothing; after a failure it may be tried again', async () => {
	vi.mocked(apiPostAuth).mockRejectedValueOnce(new Error('down'));
	expect(await Promise.all([convertIdea(1, 'task'), convertIdea(1, 'task')])).toEqual([null, null]);
	expect(apiPostAuth).toHaveBeenCalledTimes(1);
	vi.mocked(apiPostAuth).mockResolvedValue({ type: 'task', id: 8 });
	expect((await convertIdea(1, 'task'))?.id).toBe(8);
});
