/** What the sign-in page is told by the page before it: whose account is ready (its username is filled in). */
export interface SignInNote {
	username: string;
}

let waiting: SignInNote | null = null;

export function leaveSignInNote(note: SignInNote): void {
	waiting = note;
}

/** The note, once: a later visit to the sign-in page shows nothing old. */
export function takeSignInNote(): SignInNote | null {
	const note = waiting;
	waiting = null;
	return note;
}
