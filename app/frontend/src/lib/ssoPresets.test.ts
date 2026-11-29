import { describe, expect, it } from 'vitest';
import { messages as en } from './i18n/messages/en/admin';
import { firstPlaceholder, SSO_PRESETS } from './ssoPresets';

describe('SSO presets', () => {
	it('are unique, with a short name the server accepts and instructions in the catalog', () => {
		expect(new Set(SSO_PRESETS.map((p) => p.key)).size).toBe(SSO_PRESETS.length);
		expect(new Set(SSO_PRESETS.map((p) => p.slug)).size).toBe(SSO_PRESETS.length);
		for (const p of SSO_PRESETS) {
			expect(p.slug).toMatch(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/);
			expect(p.scopes.split(' ')).toContain('openid');
			expect(en).toHaveProperty(p.help);
		}
	});

	it('use https issuers that are valid URLs once the placeholders are filled in', () => {
		for (const p of SSO_PRESETS) {
			const filled = p.issuer.replace(/<[^<>]+>/g, 'example');
			expect(new URL(filled).protocol).toBe('https:');
		}
	});
});

describe('firstPlaceholder', () => {
	it('finds the first <placeholder> to type over', () => {
		const issuer = 'https://<host>/realms/<realm>';
		const at = firstPlaceholder(issuer);
		expect(at && issuer.slice(at.start, at.end)).toBe('<host>');
	});

	it('is null for a finished issuer', () => {
		expect(firstPlaceholder('https://accounts.google.com')).toBeNull();
	});
});
