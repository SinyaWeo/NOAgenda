import { describe, expect, it } from 'vitest';
import {
	applySuggestion,
	labelSuggestions,
	nameToken,
	parseQuickAdd,
	prioritySuggestions,
	projectSuggestions,
	taskTitles,
	tokenAtCaret,
	usedLabelIds,
	type QuickAddContext
} from './quick-add';

describe('taskTitles', () => {
	it('makes one title per non-empty line, trimmed', () => {
		expect(taskTitles('  one \n\ntwo\r\n three\r\n')).toEqual(['one', 'two', 'three']);
	});
	it('gives one title for a single line and none for blanks', () => {
		expect(taskTitles('single')).toEqual(['single']);
		expect(taskTitles(' \n \n')).toEqual([]);
	});
});

describe('parseQuickAdd', () => {
	// Wednesday 25 November 2026, 10:00 in Prague (UTC+1).
	const ctx: QuickAddContext = {
		now: new Date('2026-11-25T09:00:00Z'),
		timeZone: 'Europe/Prague',
		labels: [
			{ id: 7, title: 'phone' },
			{ id: 8, title: 'Deep work' }
		],
		projects: [
			{ id: 3, name: 'Home' },
			{ id: 4, name: 'Garden Shed' }
		]
	};
	const parse = (line: string, c: Partial<QuickAddContext> = {}) => parseQuickAdd(line, { ...ctx, ...c });
	const noon = (day: string) => new Date(`${day}T11:00:00Z`).toISOString();

	it('leaves a plain title alone', () => {
		expect(parse('Buy milk')).toEqual({
			title: 'Buy milk',
			dueDate: null,
			dueHasTime: false,
			priority: null,
			labelIds: [],
			projectId: null,
			repeat: null
		});
	});

	it('reads the full example', () => {
		const r = parse('Call Jan tomorrow 14:00 !3 #phone +Home every week');
		expect(r.title).toBe('Call Jan');
		expect(r.dueDate).toBe('2026-11-26T13:00:00.000Z');
		expect(r.dueHasTime).toBe(true);
		expect(r.priority).toBe(3);
		expect(r.labelIds).toEqual([7]);
		expect(r.projectId).toBe(3);
		expect(r.repeat).toEqual({ repeatMode: 'weekly', repeatAfter: 1, repeatWeekdays: null });
	});

	it('understands Czech, with or without diacritics', () => {
		expect(parse('Zavolat zítra').dueDate).toBe(noon('2026-11-26'));
		expect(parse('Zavolat zitra').dueDate).toBe(noon('2026-11-26'));
		expect(parse('Úklid dnes').dueDate).toBe(noon('2026-11-25'));
		expect(parse('Porada ve čtvrtek').dueDate).toBe(noon('2026-11-26'));
		expect(parse('Zprava za 3 dny').dueDate).toBe(noon('2026-11-28'));
		expect(parse('Revize za týden').dueDate).toBe(noon('2026-12-02'));
		expect(parse('Faktury každý měsíc').repeat).toEqual({
			repeatMode: 'monthly',
			repeatAfter: 1,
			repeatWeekdays: null
		});
	});

	it('picks weekdays, today included; "next" skips today', () => {
		expect(parse('Gym wednesday').dueDate).toBe(noon('2026-11-25'));
		expect(parse('Gym next wednesday').dueDate).toBe(noon('2026-12-02'));
		expect(parse('Gym on friday').dueDate).toBe(noon('2026-11-27'));
		expect(parse('Plan next week').dueDate).toBe(noon('2026-11-30'));
		expect(parse('Plan next month').dueDate).toBe(noon('2026-12-01'));
	});

	it('reads explicit dates and rolls a past day without a year to next year', () => {
		expect(parse('Tax 2027-03-15').dueDate).toBe(noon('2027-03-15'));
		expect(parse('Tax 15.3.').dueDate).toBe(noon('2027-03-15'));
		expect(parse('Party 24.12.').dueDate).toBe(noon('2026-12-24'));
		expect(parse('Party 24.12.2026').dueDate).toBe(noon('2026-12-24'));
		expect(parse('Nope 31.2.').dueDate).toBeNull();
		expect(parse('Nope 31.2.').title).toBe('Nope 31.2.');
	});

	it('adds months clamped to the month end', () => {
		expect(parse('Renew in 3 months', { now: new Date('2026-11-30T09:00:00Z') }).dueDate).toBe(
			noon('2027-02-28')
		);
	});

	it('reads a time of day, with or without a day', () => {
		expect(parse('Standup tomorrow 9:30')).toMatchObject({
			title: 'Standup',
			dueDate: '2026-11-26T08:30:00.000Z',
			dueHasTime: true
		});
		expect(parse('Porada ve čtvrtek v 9:30').dueDate).toBe('2026-11-26T08:30:00.000Z');
		expect(parse('Call at 3pm').dueDate).toBe('2026-11-25T14:00:00.000Z');
		// A lone time is today, or tomorrow once it has passed (it is 10:00 in Prague).
		expect(parse('Standup 11:00').dueDate).toBe('2026-11-25T10:00:00.000Z');
		expect(parse('Standup 9:00').dueDate).toBe('2026-11-26T08:00:00.000Z');
		expect(parse('Gym every monday 7:00')).toMatchObject({
			dueDate: '2026-11-30T06:00:00.000Z',
			dueHasTime: true
		});
	});

	it('a day without a time stays a whole day; a bad time stays in the title', () => {
		expect(parse('Standup tomorrow')).toMatchObject({ dueDate: noon('2026-11-26'), dueHasTime: false });
		expect(parse('Score 25:00 tomorrow')).toMatchObject({ title: 'Score 25:00', dueHasTime: false });
		expect(parse('Ratio 13pm')).toMatchObject({ title: 'Ratio 13pm', dueDate: null });
	});

	it('keeps the wall-clock time across a daylight-saving change', () => {
		// Sunday 29 March 2026: Prague moves from UTC+1 to UTC+2.
		expect(parse('Brunch sunday 11:00', { now: new Date('2026-03-27T09:00:00Z') }).dueDate).toBe(
			'2026-03-29T09:00:00.000Z'
		);
	});

	it('stores noon in the user zone across a daylight-saving change', () => {
		// Sunday 29 March 2026: Prague moves from UTC+1 to UTC+2.
		expect(parse('Brunch sunday', { now: new Date('2026-03-27T09:00:00Z') }).dueDate).toBe(
			'2026-03-29T10:00:00.000Z'
		);
	});

	it('starts a repeat without a date today, or on its weekday', () => {
		expect(parse('Water plants daily').dueDate).toBe(noon('2026-11-25'));
		expect(parse('Water plants daily').repeat).toEqual({
			repeatMode: 'default',
			repeatAfter: 1,
			repeatWeekdays: null
		});
		const r = parse('Bins every friday');
		expect(r.repeat).toEqual({ repeatMode: 'weekly', repeatAfter: 1, repeatWeekdays: '5' });
		expect(r.dueDate).toBe(noon('2026-11-27'));
		expect(parse('Review every 2 weeks').repeat?.repeatAfter).toBe(2);
		expect(parse('Insurance every year').repeat).toEqual({
			repeatMode: 'monthly',
			repeatAfter: 12,
			repeatWeekdays: null
		});
		expect(parse('Úterky každé úterý').repeat?.repeatWeekdays).toBe('2');
	});

	it('takes words that every JavaScript object knows as plain words', () => {
		for (const line of [
			'Fix constructor bug',
			'next constructor',
			'in constructor',
			'every constructor',
			'__proto__'
		])
			expect(parseQuickAdd(line, ctx)).toMatchObject({ title: line, dueDate: null, repeat: null });
	});

	it('a time already past today moves on, unless today was asked for', () => {
		// It is Wednesday 10:00.
		const due = (line: string) => parseQuickAdd(line, ctx).dueDate;
		expect(due('every day 8:00 pills')).toBe('2026-11-26T07:00:00.000Z');
		expect(due('every day 11:00 pills')).toBe('2026-11-25T10:00:00.000Z');
		expect(due('every wednesday 8:00 standup')).toBe('2026-12-02T07:00:00.000Z');
		expect(due('8:00 wednesday standup')).toBe('2026-12-02T07:00:00.000Z');
		expect(due('every week 8:00 report')).toBe('2026-11-26T07:00:00.000Z');
		expect(due('today 8:00 call')).toBe('2026-11-25T07:00:00.000Z');
		expect(due('2026-11-25 8:00 call')).toBe('2026-11-25T07:00:00.000Z');
	});

	it('týdně is weekly, 3 týdne is three weeks', () => {
		const weekly = { repeatMode: 'weekly', repeatAfter: 1, repeatWeekdays: null };
		expect(parseQuickAdd('úklid týdně', ctx)).toMatchObject({ title: 'úklid', repeat: weekly });
		expect(parseQuickAdd('uklid tydne', ctx)).toMatchObject({ title: 'uklid', repeat: weekly });
		expect(parseQuickAdd('dovolená 3 týdne', ctx)).toMatchObject({ title: 'dovolená 3 týdne', repeat: null });
		expect(parseQuickAdd('dovolena 3 tydne', ctx)).toMatchObject({ title: 'dovolena 3 tydne', repeat: null });
		expect(parseQuickAdd('každé 3 týdne úklid', ctx).repeat).toMatchObject({ repeatAfter: 3 });
	});

	it('matches labels and projects case-insensitively, quoted for spaces', () => {
		const r = parse('Write #"deep work" +"garden shed"');
		expect(r.labelIds).toEqual([8]);
		expect(r.projectId).toBe(4);
		expect(r.title).toBe('Write');
	});

	it('matches a built-in label by its title in any language; a personal label of that name wins', () => {
		const labels = [
			{ id: 1, title: 'Urgent', builtinKey: 'urgent' },
			{ id: 2, title: 'Bug', builtinKey: 'bug' },
			{ id: 9, title: 'chyba' }
		];
		expect(parse('Call #urgent', { labels }).labelIds).toEqual([1]);
		expect(parse('Call #naléhavé', { labels }).labelIds).toEqual([1]);
		expect(parse('Fix #bug', { labels }).labelIds).toEqual([2]);
		expect(parse('Fix #chyba', { labels }).labelIds).toEqual([9]);
	});

	it('keeps unknown labels/projects, ordinary words and escaped keywords in the title', () => {
		expect(parse('Fix #1 bug +1 idea').title).toBe('Fix #1 bug +1 idea');
		expect(parse('Plan next steps in the garden').title).toBe('Plan next steps in the garden');
		expect(parse('Read \\today newsletter').title).toBe('Read today newsletter');
		expect(parse('Read \\today newsletter').dueDate).toBeNull();
	});

	it('takes only the first value of each field', () => {
		const r = parse('Move today tomorrow !2 !4');
		expect(r.dueDate).toBe(noon('2026-11-25'));
		expect(r.priority).toBe(2);
		expect(r.title).toBe('Move tomorrow !4');
	});

	it('falls back to the whole line when only tokens were given', () => {
		expect(parse('tomorrow').title).toBe('tomorrow');
	});
});

describe('tokenAtCaret', () => {
	const at = (text: string) => tokenAtCaret(text.replace('|', ''), text.indexOf('|'));

	it('finds a sign right after a space or at the start', () => {
		expect(at('Call !|')).toEqual({ trigger: '!', query: '', start: 5, end: 6 });
		expect(at('#ph|')).toEqual({ trigger: '#', query: 'ph', start: 0, end: 3 });
	});
	it('covers the whole word when the caret is inside it', () => {
		expect(at('Call #ph|one today')).toEqual({ trigger: '#', query: 'phone', start: 5, end: 11 });
	});
	it('ignores a sign inside a word, an escaped one and a finished word', () => {
		expect(at('a#b|')).toBeNull();
		expect(at('\\#ph|')).toBeNull();
		expect(at('#ph |')).toBeNull();
		expect(at('plain|')).toBeNull();
	});
	it('keeps an open quote together, spaces included', () => {
		expect(at('x #"deep w|')).toEqual({ trigger: '#', query: 'deep w', start: 2, end: 10 });
		expect(at('#"deep w|ork" y')).toEqual({ trigger: '#', query: 'deep work', start: 0, end: 12 });
		expect(at('#"deep work" |')).toBeNull();
	});
	it('finds a project sign, quoted or not', () => {
		expect(at('x +Ho|')).toEqual({ trigger: '+', query: 'Ho', start: 2, end: 5 });
		expect(at('+"Garden S|')).toEqual({ trigger: '+', query: 'Garden S', start: 0, end: 10 });
	});
	it('closes after a lone sign and a space, which stays plain text', () => {
		const plain: QuickAddContext = { now: new Date(), timeZone: 'UTC', labels: [], projects: [] };
		for (const sign of ['!', '#', '+']) {
			expect(at(`Fix ${sign} |`)).toBeNull();
			expect(parseQuickAdd(`Fix ${sign} 12`, plain).title).toBe(`Fix ${sign} 12`);
		}
	});
	it('works on any line of a multi-line text', () => {
		expect(at('one\n!|')).toEqual({ trigger: '!', query: '', start: 4, end: 5 });
	});
});

describe('prioritySuggestions', () => {
	const names: Record<number, string> = { 1: 'Low', 2: 'Medium', 3: 'High', 4: 'Urgent', 5: 'Do now' };
	const name = (p: number) => names[p];
	it('offers all for an empty query', () => {
		expect(prioritySuggestions('', name)).toEqual([1, 2, 3, 4, 5]);
	});
	it('matches the number or the start of the name', () => {
		expect(prioritySuggestions('3', name)).toEqual([3]);
		expect(prioritySuggestions('hi', name)).toEqual([3]);
		expect(prioritySuggestions('x', name)).toEqual([]);
	});
});

describe('labelSuggestions', () => {
	const labels = [
		{ id: 1, title: 'Urgent', builtinKey: 'urgent' },
		{ id: 7, title: 'phone' },
		{ id: 8, title: 'Deep work' },
		{ id: 9, title: 'Kancelář' }
	];
	it('offers all for an empty query', () => {
		expect(labelSuggestions(labels, '').map((l) => l.id)).toEqual([1, 7, 8, 9]);
	});
	it('ignores case and accents, names starting with the query first', () => {
		expect(labelSuggestions(labels, 'kancelar').map((l) => l.id)).toEqual([9]);
		expect(labelSuggestions(labels, 'k').map((l) => l.id)).toEqual([9, 8]);
	});
	it('finds a built-in by its name in another language', () => {
		expect(labelSuggestions(labels, 'nalé').map((l) => l.id)).toEqual([1]);
	});
	it('leaves out excluded labels', () => {
		expect(labelSuggestions(labels, '', [7, 8]).map((l) => l.id)).toEqual([1, 9]);
	});
});

describe('nameToken', () => {
	it('quotes a name with a space', () => {
		expect(nameToken('#', 'phone')).toBe('#phone');
		expect(nameToken('#', 'Deep work')).toBe('#"Deep work"');
		expect(nameToken('+', 'Home')).toBe('+Home');
		expect(nameToken('+', 'Garden Shed')).toBe('+"Garden Shed"');
	});
});

describe('projectSuggestions', () => {
	const projects = [
		{ id: 3, name: 'Home' },
		{ id: 4, name: 'Garden Shed' },
		{ id: 5, name: 'Údržba' },
		{ id: 6, name: '' }
	];
	it('offers every named project for an empty query', () => {
		expect(projectSuggestions(projects, '').map((p) => p.id)).toEqual([3, 4, 5]);
	});
	it('ignores case and accents, names starting with the query first', () => {
		expect(projectSuggestions(projects, 'udr').map((p) => p.id)).toEqual([5]);
		expect(projectSuggestions(projects, 'e').map((p) => p.id)).toEqual([3, 4]);
		expect(projectSuggestions(projects, 's').map((p) => p.id)).toEqual([4]);
	});
});

describe('usedLabelIds', () => {
	const labels = [
		{ id: 7, title: 'phone' },
		{ id: 8, title: 'Deep work' }
	];
	it('reads only the caret line and skips the token being typed', () => {
		const text = '#phone a\nb #"deep work" #ph';
		const token = tokenAtCaret(text, text.length);
		expect(token).not.toBeNull();
		expect(usedLabelIds(text, token!, labels)).toEqual([8]);
	});
});

describe('applySuggestion', () => {
	it('replaces the token and adds a space', () => {
		const text = 'Call !';
		expect(applySuggestion(text, tokenAtCaret(text, 6)!, '!3')).toEqual({ text: 'Call !3 ', caret: 8 });
	});
	it('does not double a following space', () => {
		const text = 'Call #ph today';
		expect(applySuggestion(text, tokenAtCaret(text, 8)!, '#phone')).toEqual({
			text: 'Call #phone today',
			caret: 12
		});
	});
});
