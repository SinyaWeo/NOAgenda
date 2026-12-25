import { describe, expect, it } from 'vitest';
import { isOwnPage } from './shell';

describe('isOwnPage', () => {
	const files = new Set(['/_app/immutable/entry/start.A.js', '/_app/immutable/entry/app.A.js']);
	const page = (...names: string[]) =>
		names.map((n) => `<link href="./_app/immutable/entry/${n}" rel="modulepreload">`).join('') +
		`<script nonce="x">import("./_app/immutable/entry/${names[0]}")</script>`;

	it('takes a page of this version', () => {
		expect(isOwnPage(page('start.A.js', 'app.A.js'), files)).toBe(true);
	});

	it('refuses one of another version, also in part, and any other page', () => {
		expect(isOwnPage(page('start.B.js', 'app.B.js'), files)).toBe(false);
		expect(isOwnPage(page('start.A.js', 'app.B.js'), files)).toBe(false);
		expect(isOwnPage('<html>Welcome to the hotel</html>', files)).toBe(false);
	});
});
