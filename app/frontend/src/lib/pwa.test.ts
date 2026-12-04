import { describe, expect, it } from 'vitest';
import { buildManifest, shortName } from './pwa';

describe('shortName', () => {
	it('keeps a short name as it is', () => {
		expect(shortName('NOAgenda')).toBe('NOAgenda');
		expect(shortName('  Acme Tasks ')).toBe('Acme Tasks');
	});

	it('uses the first word of a long name', () => {
		expect(shortName('Acme Project Planner')).toBe('Acme');
	});

	it('cuts a long single word', () => {
		expect(shortName('Supercalifragilistic')).toBe('Supercalifra');
	});
});

describe('buildManifest', () => {
	it('describes an installable standalone app under the instance name', () => {
		const m = buildManifest('Acme Project Planner');
		expect(m.name).toBe('Acme Project Planner');
		expect(m.short_name).toBe('Acme');
		expect(m.display).toBe('standalone');
		expect(m.start_url).toBe('/dashboard');
		expect(m.icons.map((i) => i.sizes)).toContain('512x512');
		expect(m.icons.some((i) => i.purpose === 'maskable')).toBe(true);
	});
});
