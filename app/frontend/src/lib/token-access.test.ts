import { describe, expect, it } from 'vitest';
import { canLeak, isEmptyAccess, newTokenAccess, tokenAccessOf, tokenAccessPayload } from './token-access';
import type { ApiTokenInfo, TokenProjectOption, TokenScope } from './types';

const option = (id: number, shared: boolean, parentId: number | null = null): TokenProjectOption => ({
	id,
	name: `P${id}`,
	parentId,
	shared
});
const grant = (projectId: number, scope: TokenScope, comment = false) => ({
	projectId,
	name: null,
	scope,
	comment
});
const limited = (over: Partial<ReturnType<typeof newTokenAccess>>) => ({
	...newTokenAccess(),
	limited: true,
	...over
});

describe('tokenAccessPayload', () => {
	it('sends one scope, or only the lists of a limited token', () => {
		expect(tokenAccessPayload({ ...newTokenAccess(), scope: 'add', projects: [grant(1, 'write')] })).toEqual({
			limited: false,
			scope: 'add'
		});
		expect(tokenAccessPayload(limited({ projects: [grant(1, 'write', true)], ideas: 'read' }))).toEqual({
			limited: true,
			projects: [{ projectId: 1, scope: 'write', comment: true }],
			personal: null,
			ideas: 'read'
		});
	});

	it('gives back what a token has', () => {
		const token: ApiTokenInfo = {
			id: 1,
			name: 'bot',
			createdAt: '',
			limited: true,
			scope: null,
			projects: [{ projectId: 1, name: 'A', scope: 'add', comment: false }],
			personal: { scope: 'read', comment: true },
			ideas: null
		};
		expect(tokenAccessPayload(tokenAccessOf(token))).toEqual({
			limited: true,
			projects: [{ projectId: 1, scope: 'add', comment: false }],
			personal: { scope: 'read', comment: true },
			ideas: null
		});
	});
});

describe('isEmptyAccess', () => {
	it('is about limited tokens only', () => {
		expect(isEmptyAccess(newTokenAccess())).toBe(false);
		expect(isEmptyAccess(limited({}))).toBe(true);
		expect(isEmptyAccess(limited({ ideas: 'read' }))).toBe(false);
	});
});

describe('canLeak', () => {
	const options = [option(1, false), option(2, true), option(3, true, 1)];

	it('needs both something private to read and a shared place to write', () => {
		expect(canLeak(limited({ projects: [grant(2, 'write')] }), options)).toBe(false);
		expect(canLeak(limited({ projects: [grant(2, 'write')], ideas: 'read' }), options)).toBe(true);
		expect(canLeak(limited({ projects: [grant(2, 'read')], ideas: 'read' }), options)).toBe(false);
		expect(canLeak(limited({ projects: [grant(2, 'read', true)], ideas: 'read' }), options)).toBe(true);
	});

	it('sees a shared subproject inside a private project, unless that one may only be read', () => {
		expect(canLeak(limited({ projects: [grant(1, 'add')] }), options)).toBe(true);
		expect(canLeak(limited({ projects: [grant(1, 'add'), grant(3, 'read')] }), options)).toBe(false);
	});
});
