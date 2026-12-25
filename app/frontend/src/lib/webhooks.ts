import type { WebhookInfo } from '#lib/types.js';

/** The events offered for a webhook; `*` (all of them) comes on top of these. */
export const WEBHOOK_EVENTS = [
	'task.created',
	'task.updated',
	'task.deleted',
	'project.created',
	'project.updated',
	'project.deleted',
	'comment.created'
];

export interface WebhookForm {
	url: string;
	event: string;
	/** A new signing secret; the saved one is never shown. */
	secret: string;
	clearSecret: boolean;
}

export const emptyWebhook = (): WebhookForm => ({ url: '', event: '*', secret: '', clearSecret: false });

export const webhookForm = (w: WebhookInfo): WebhookForm => ({
	url: w.url,
	event: w.event,
	secret: '',
	clearSecret: false
});

/** The events to choose from; one set through the API that we do not list stays among them. */
export const eventOptions = (current?: string): string[] =>
	!current || current === '*' || WEBHOOK_EVENTS.includes(current)
		? WEBHOOK_EVENTS
		: [...WEBHOOK_EVENTS, current];

/** A new address asks for the signing secret again (or for its removal): the API refuses the change without it. */
export const lacksSecret = (saved: WebhookInfo, form: WebhookForm): boolean =>
	!!saved.hasSecret && form.url.trim() !== saved.url && !form.secret && !form.clearSecret;

/** Only what was changed: an untouched secret stays as it is, null removes it. */
export function webhookChanges(
	saved: WebhookInfo,
	form: WebhookForm
): { url?: string; event?: string; secret?: string | null } {
	const url = form.url.trim();
	return {
		...(url !== saved.url ? { url } : {}),
		...(form.event !== saved.event ? { event: form.event } : {}),
		...(form.clearSecret ? { secret: null } : form.secret ? { secret: form.secret } : {})
	};
}
