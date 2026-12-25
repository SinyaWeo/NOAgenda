import { describe, expect, it } from 'vitest';
import type { WebhookInfo } from './types';
import { eventOptions, lacksSecret, WEBHOOK_EVENTS, webhookChanges, webhookForm } from './webhooks';

const saved = { id: 1, url: 'https://a.example/x', event: 'task.created', hasSecret: true } as WebhookInfo;

describe('webhookChanges', () => {
	it('sends nothing for an untouched form, so the saved secret stays', () => {
		expect(webhookChanges(saved, webhookForm(saved))).toEqual({});
	});
	it('sends only what was changed', () => {
		expect(webhookChanges(saved, { ...webhookForm(saved), url: ' https://b.example/ ' })).toEqual({
			url: 'https://b.example/'
		});
		expect(webhookChanges(saved, { ...webhookForm(saved), event: '*', secret: 'new' })).toEqual({
			event: '*',
			secret: 'new'
		});
	});
	it('null takes the secret away', () => {
		expect(webhookChanges(saved, { ...webhookForm(saved), clearSecret: true })).toEqual({ secret: null });
	});
});

describe('lacksSecret', () => {
	it('a new address needs the secret again, or its removal', () => {
		const moved = { ...webhookForm(saved), url: 'https://b.example/' };
		expect(lacksSecret(saved, moved)).toBe(true);
		expect(lacksSecret(saved, { ...moved, secret: 's' })).toBe(false);
		expect(lacksSecret(saved, { ...moved, clearSecret: true })).toBe(false);
		expect(lacksSecret({ ...saved, hasSecret: false }, moved)).toBe(false);
		expect(lacksSecret(saved, { ...webhookForm(saved), event: '*' })).toBe(false);
	});
});

describe('eventOptions', () => {
	it('keeps an event set through the API that is not offered', () => {
		expect(eventOptions('idea.created')).toEqual([...WEBHOOK_EVENTS, 'idea.created']);
		expect(eventOptions('*')).toEqual(WEBHOOK_EVENTS);
		expect(eventOptions()).toEqual(WEBHOOK_EVENTS);
	});
});
