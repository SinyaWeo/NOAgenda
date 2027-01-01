import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiError } from './api';
import { cancelConflict, pendingConflict, saveText, type TextChoice } from './textConflict.svelte';

const changed = (current: string, version?: number) =>
	new ApiError('changed', 409, { code: 'TEXT_CHANGED', current, version });

/** Answer the question once it is asked; returns the texts it showed. */
async function answer(choice: TextChoice) {
	await vi.waitFor(() => expect(pendingConflict.current).not.toBeNull());
	const { mine, theirs, resolve } = pendingConflict.current!;
	pendingConflict.current = null;
	resolve(choice);
	return { mine, theirs };
}

describe('saveText', () => {
	afterEach(cancelConflict);

	it('saves without asking when nobody else changed the text', async () => {
		const save = vi.fn().mockResolvedValue({});
		expect(await saveText('mine', 'old', save)).toEqual({ done: true });
		expect(save.mock.calls).toEqual([['old', undefined]]);
	});

	it('shows both texts, and saves mine over the one that was shown', async () => {
		const save = vi.fn().mockRejectedValueOnce(changed('theirs')).mockResolvedValue({});
		const saving = saveText('mine', 'old', save);
		expect(await answer('mine')).toEqual({ mine: 'mine', theirs: 'theirs' });
		expect(await saving).toEqual({ done: true });
		expect(save.mock.calls).toEqual([
			['old', undefined],
			['theirs', undefined]
		]);
	});

	it('asks again when it was changed once more meanwhile', async () => {
		const save = vi.fn().mockRejectedValueOnce(changed('second')).mockRejectedValueOnce(changed('third'));
		const saving = saveText('mine', 'first', save);
		await answer('mine');
		expect((await answer('theirs')).theirs).toBe('third');
		expect(await saving).toEqual({ done: true, theirs: 'third' });
	});

	it('goes on editing against the text that was shown, also when that is empty', async () => {
		const save = vi.fn().mockRejectedValue(changed(''));
		const saving = saveText('mine', 'old', save);
		await answer(null);
		expect(await saving).toEqual({ done: false, seen: '' });
	});

	it('saves a document over the version that was shown', async () => {
		const save = vi.fn().mockRejectedValueOnce(changed('theirs', 7)).mockRejectedValue(changed('newer', 8));
		const saving = saveText('mine', 'old', save);
		await answer('mine');
		await answer(null);
		expect(await saving).toEqual({ done: false, seen: 'newer', version: 8 });
		expect(save.mock.calls[1]).toEqual(['theirs', 7]);
	});

	it('passes any other error on', async () => {
		const error = new ApiError('busy', 409, { code: 'BUSY' });
		await expect(saveText('mine', 'old', () => Promise.reject(error))).rejects.toBe(error);
		expect(pendingConflict.current).toBeNull();
	});

	it('reads the present text from the answer of the server', async () => {
		const body = { statusCode: 409, code: 'TEXT_CHANGED', message: 'x', current: 'now' };
		expect(await apiError(Response.json(body, { status: 409 }))).toMatchObject({
			status: 409,
			code: 'TEXT_CHANGED',
			current: 'now'
		});
		const plain = await apiError(new Response('not json', { status: 400 }));
		expect(plain.code).toBeUndefined();
	});
});
