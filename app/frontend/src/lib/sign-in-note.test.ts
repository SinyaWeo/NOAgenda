import { expect, it } from 'vitest';
import { leaveSignInNote, takeSignInNote } from './sign-in-note';

it('gives the note to the sign-in page once', () => {
	expect(takeSignInNote()).toBeNull();
	leaveSignInNote({ username: 'ivy' });
	expect(takeSignInNote()).toEqual({ username: 'ivy' });
	expect(takeSignInNote()).toBeNull();
});
