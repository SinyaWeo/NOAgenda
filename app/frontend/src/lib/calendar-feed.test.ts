import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/api.js', () => ({ API_BASE: 'http://localhost:3000' }));

import { feedUrl, webcalUrl } from './calendar-feed';

describe('feedUrl', () => {
	it('resolves a relative API base against the page origin', () => {
		expect(feedUrl('noc_abc', 'https://noa.example', '/api')).toBe(
			'https://noa.example/api/calendar/noc_abc.ics'
		);
		expect(feedUrl('noc_abc', 'https://noa.example', '/api/')).toBe(
			'https://noa.example/api/calendar/noc_abc.ics'
		);
	});
	it('keeps an absolute API base', () => {
		expect(feedUrl('noc_abc', 'http://localhost:5173', 'http://localhost:3000')).toBe(
			'http://localhost:3000/calendar/noc_abc.ics'
		);
		expect(feedUrl('noc_abc', 'http://localhost:5173')).toBe('http://localhost:3000/calendar/noc_abc.ics');
	});
});

describe('webcalUrl', () => {
	it('swaps the scheme', () => {
		expect(webcalUrl('https://noa.example/api/calendar/x.ics')).toBe(
			'webcal://noa.example/api/calendar/x.ics'
		);
		expect(webcalUrl('http://localhost:3000/calendar/x.ics')).toBe('webcal://localhost:3000/calendar/x.ics');
	});
});
