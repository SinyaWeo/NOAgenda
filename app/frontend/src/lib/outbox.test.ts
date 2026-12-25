import { describe, expect, it } from 'vitest';
import { isQueueable, parseOutbox, parseTexts, replayOutcome, writtenText } from './outbox';

describe('isQueueable', () => {
	it('allows creating tasks and ideas', () => {
		expect(isQueueable('POST', '/tasks', { title: 'Buy milk', inbox: true })).toBe(true);
		expect(isQueueable('POST', '/ideas', { text: 'Maybe', inbox: true })).toBe(true);
	});

	it('allows ticking a task, an idea or a checklist item', () => {
		expect(isQueueable('PUT', '/tasks/12', { status: 'done' })).toBe(true);
		expect(isQueueable('PUT', '/tasks/12', { status: null })).toBe(true);
		expect(isQueueable('PUT', '/ideas/3', { done: true })).toBe(true);
		expect(isQueueable('PATCH', '/tasks/12/checklist/7', { done: false })).toBe(true);
	});

	it('a tick may name the cycle it completes', () => {
		expect(isQueueable('PUT', '/tasks/3', { status: 'done', cycleDue: null })).toBe(true);
	});
	it('refuses other fields, paths and methods', () => {
		expect(isQueueable('PUT', '/tasks/12', { status: 'done', title: 'x' })).toBe(false);
		expect(isQueueable('PUT', '/tasks/12', {})).toBe(false);
		expect(isQueueable('PUT', '/ideas/3', { text: 'new' })).toBe(false);
		expect(isQueueable('POST', '/tasks/12/labels', { labelId: 1 })).toBe(false);
		expect(isQueueable('POST', '/projects', { title: 'P' })).toBe(false);
		expect(isQueueable('DELETE', '/tasks/12', {})).toBe(false);
		expect(isQueueable('POST', '/tasks', null)).toBe(false);
	});
});

describe('replayOutcome', () => {
	it('classifies answers', () => {
		expect(replayOutcome(201)).toBe('done');
		expect(replayOutcome('network')).toBe('retry');
		expect(replayOutcome(503)).toBe('retry');
		expect(replayOutcome(429)).toBe('retry');
		expect(replayOutcome(401)).toBe('signedOut');
		expect(replayOutcome(404)).toBe('dropped');
		expect(replayOutcome(409)).toBe('dropped');
		expect(replayOutcome(403)).toBe('dropped');
		expect(replayOutcome(403, true)).toBe('blocked');
		expect(replayOutcome(409, false, true)).toBe('retry');
	});
});

describe('parseOutbox', () => {
	it('keeps only valid, still allowed entries', () => {
		const ok = { id: 'a', method: 'PUT', path: '/tasks/1', body: { status: 'done' }, createdAt: 1 };
		const bad = { id: 'b', method: 'DELETE', path: '/tasks/1', body: {}, createdAt: 2 };
		expect(parseOutbox(JSON.stringify([ok, bad, 'junk']))).toEqual([ok]);
		expect(parseOutbox('not json')).toEqual([]);
		expect(parseOutbox(null)).toEqual([]);
	});
});

describe('writtenText', () => {
	it('is what the user typed, and nothing for a tick', () => {
		const post = (body: unknown) => writtenText({ method: 'POST', body });
		expect(post({ text: 'An idea', inbox: true })).toBe('An idea');
		expect(post({ title: 'Milk' })).toBe('Milk');
		expect(post({ title: 'Milk', description: 'two litres' })).toBe('Milk\ntwo litres');
		expect(post({ title: 'Milk', description: 'Milk\ntwo litres' })).toBe('Milk\ntwo litres');
		expect(writtenText({ method: 'PUT', body: { status: 'done' } })).toBeNull();
	});
});

describe('parseTexts', () => {
	it('survives anything in storage', () => {
		expect(parseTexts('["a",1,null,"b"]')).toEqual(['a', 'b']);
		expect(parseTexts('{')).toEqual([]);
		expect(parseTexts(null)).toEqual([]);
	});
});
