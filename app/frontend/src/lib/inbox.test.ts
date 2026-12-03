import { describe, expect, it } from 'vitest';
import type { Task } from '#lib/types.js';
import { inboxUndo, inboxWrite, type InboxItem } from './inbox.js';

const task = (extra: Partial<Task> = {}): InboxItem => ({
	kind: 'task',
	id: 7,
	text: 'T',
	createdAt: '',
	task: { id: 7, title: 'T', status: 'in_progress', ...extra } as Task
});
const idea: InboxItem = { kind: 'idea', id: 9, text: 'I', createdAt: '' };

describe('inboxWrite', () => {
	it('moves a task by parent and an idea by project', () => {
		expect(inboxWrite(task(), { type: 'move', projectId: 3 })).toEqual({
			path: '/tasks/7',
			body: { parentId: 3 }
		});
		expect(inboxWrite(idea, { type: 'move', projectId: 3 })).toEqual({
			path: '/ideas/9',
			body: { projectId: 3 }
		});
	});

	it('keeps and completes', () => {
		expect(inboxWrite(task(), { type: 'keep' }).body).toEqual({ inbox: false });
		expect(inboxWrite(task(), { type: 'done' }).body).toEqual({ status: 'done' });
		expect(inboxWrite(idea, { type: 'done' }).body).toEqual({ done: true });
	});
});

describe('inboxUndo', () => {
	it('takes a task out of the project before putting it back in the Inbox', () => {
		expect(inboxUndo(task(), { type: 'move', projectId: 3 })).toEqual([
			{ path: '/tasks/7', body: { parentId: null } },
			{ path: '/tasks/7', body: { inbox: true } }
		]);
	});

	it('restores the previous status of a completed task', () => {
		expect(inboxUndo(task(), { type: 'done' })).toEqual([
			{ path: '/tasks/7', body: { status: 'in_progress' } },
			{ path: '/tasks/7', body: { inbox: true } }
		]);
		expect(inboxUndo(task({ status: null }), { type: 'done' })?.[0].body).toEqual({ status: 'open' });
	});

	it('cannot undo completing a repeating task', () => {
		expect(inboxUndo(task({ repeatAfter: 1 }), { type: 'done' })).toBeNull();
		expect(inboxUndo(task({ repeatAfter: 1 }), { type: 'keep' })).toEqual([
			{ path: '/tasks/7', body: { inbox: true } }
		]);
	});

	it('undoes an idea in one write', () => {
		expect(inboxUndo(idea, { type: 'move', projectId: 3 })).toEqual([
			{ path: '/ideas/9', body: { inbox: true, projectId: null } }
		]);
		expect(inboxUndo(idea, { type: 'done' })).toEqual([
			{ path: '/ideas/9', body: { inbox: true, done: false } }
		]);
		expect(inboxUndo(idea, { type: 'keep' })).toEqual([{ path: '/ideas/9', body: { inbox: true } }]);
	});
});
