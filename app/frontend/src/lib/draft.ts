/**
 * A field is emptied when its text is sent, so that what is typed while it is being saved stays. When the save fails,
 * the text goes back: this is what the field then holds, with whatever was typed since after it.
 */
export function giveBack(sent: string, now: string, between = ' '): string {
	return now.trim() ? `${sent}${between}${now}` : sent;
}
