import { afterEach, describe, expect, it } from 'vitest';
import { locale } from '#lib/i18n/index.js';
import { isBuiltinLabel, labelNames, labelTitle, labelTitleOf } from './labels';

describe('labels', () => {
	afterEach(() => (locale.current = 'en'));

	it('shows a built-in label in the current language and a personal one as typed', () => {
		const urgent = { title: 'Urgent', builtinKey: 'urgent' };
		expect(labelTitle(urgent)).toBe('Urgent');
		locale.current = 'cs';
		expect(labelTitle(urgent)).toBe('Naléhavé');
		expect(labelTitle({ title: 'my own', builtinKey: null })).toBe('my own');
	});

	it('falls back to the stored title for a key the catalog does not know', () => {
		locale.current = 'cs';
		expect(labelTitle({ title: 'Later', builtinKey: 'later' })).toBe('Later');
	});

	it('labelTitleOf handles activity values', () => {
		locale.current = 'cs';
		expect(labelTitleOf('Bug', 'bug')).toBe('Chyba');
		expect(labelTitleOf('Bug', null)).toBe('Bug');
		expect(labelTitleOf(null, null)).toBe('');
	});

	it('labelNames lists every language for a built-in, only the title for a personal label', () => {
		expect(labelNames({ title: 'Waiting', builtinKey: 'waiting' }).sort()).toEqual(['Waiting', 'Čeká se']);
		expect(labelNames({ title: 'x' })).toEqual(['x']);
		expect(isBuiltinLabel({ builtinKey: 'bug' })).toBe(true);
		expect(isBuiltinLabel({})).toBe(false);
	});
});
