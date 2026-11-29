import { describe, expect, it } from 'vitest';
import { safeRedirect } from './redirect';

describe('safeRedirect', () => {
	it('keeps pages on this site', () => {
		expect(safeRedirect('/projects/4?view=list')).toBe('/projects/4?view=list');
	});

	it.each([
		null,
		'',
		'https://evil.example',
		'//evil.example',
		'/\\evil.example',
		'/user/login',
		'/user/login/sso'
	])('sends %s to the dashboard', (target) => expect(safeRedirect(target)).toBe('/dashboard'));
});
