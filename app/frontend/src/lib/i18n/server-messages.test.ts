import { beforeEach, describe, expect, it } from 'vitest';
import { locale } from './locale.svelte';
import { localizeServerMessage } from './server-messages';

describe('localizeServerMessage', () => {
	beforeEach(() => (locale.current = 'cs'));

	it('translates messages the backend really sends', () => {
		expect(localizeServerMessage('Invalid credentials, or the account is temporarily locked')).toBe(
			'Neplatné přihlašovací údaje, nebo je účet dočasně uzamčen'
		);
		expect(localizeServerMessage('Username or email is already in use')).toBe(
			'Uživatelské jméno nebo e‑mail už se používá'
		);
		expect(localizeServerMessage('This API token is read-only')).toBe('Tento API token je jen pro čtení');
	});

	it('says which proof is wanted, and that a started change of the authenticator app has ended', () => {
		expect(
			localizeServerMessage('Two-factor authentication is on: enter a code from your authenticator app')
		).toBe('Dvoufázové ověření je zapnuté: zadejte kód z ověřovací aplikace.');
		expect(localizeServerMessage('Two-factor authentication is off: enter your password')).toBe(
			'Dvoufázové ověření je vypnuté: zadejte heslo.'
		);
		expect(localizeServerMessage('The change of the authenticator app has expired, please start again')).toBe(
			'Změna ověřovací aplikace vypršela, začněte prosím znovu.'
		);
	});

	it('translates the single sign-on messages, also the ones with a comma or a value', () => {
		expect(localizeServerMessage('The sign-in has expired, please start again')).toBe(
			'Přihlášení vypršelo. Začněte prosím znovu.'
		);
		expect(localizeServerMessage('Invalid email domain "x y"')).toBe('Neplatná e‑mailová doména „x y“');
		expect(localizeServerMessage('Could not read the OpenID configuration of the issuer: timeout')).toBe(
			'Konfiguraci OpenID vydavatele se nepodařilo načíst: timeout'
		);
	});

	it('translates class-validator messages and the field name', () => {
		expect(localizeServerMessage('password must be longer than or equal to 8 characters')).toBe(
			'Heslo: minimální délka je 8 znaků'
		);
		expect(localizeServerMessage('email must be an email')).toBe('E‑mail: zadejte platnou e‑mailovou adresu');
		expect(localizeServerMessage('name should not be empty')).toBe('Název: nesmí být prázdné');
		expect(localizeServerMessage('priority must not be greater than 5')).toBe('Priorita: musí být nejvýše 5');
		expect(localizeServerMessage('status must be one of the following values: open, in_progress, done')).toBe(
			'Stav: povolené hodnoty jsou open, in_progress, done'
		);
	});

	it('translates the project deadline refusal with its counts (not split at the comma)', () => {
		expect(localizeServerMessage('Due after the project deadline: 2 tasks, 1 subprojects')).toBe(
			'Některé položky mají termín až po tomto datu: úkoly 2, podprojekty 1. Nejdřív je přesuňte.'
		);
	});

	it('translates several joined messages one by one', () => {
		expect(localizeServerMessage('name should not be empty, email must be an email')).toBe(
			'Název: nesmí být prázdné, E‑mail: zadejte platnou e‑mailovou adresu'
		);
	});

	it('shows an unknown message exactly as the server sent it', () => {
		expect(localizeServerMessage('Something brand new')).toBe('Something brand new');
	});

	it('uses English when the language is English', () => {
		locale.current = 'en';
		expect(localizeServerMessage('password must be longer than or equal to 8 characters')).toBe(
			'Password must be at least 8 characters'
		);
	});

	it('translates why a webhook or channel test failed', () => {
		expect(localizeServerMessage('Timed out')).toBe('server neodpověděl včas');
		expect(localizeServerMessage('Redirects are not followed')).toBe(
			'adresa přesměrovává jinam, a to se nenásleduje'
		);
		expect(localizeServerMessage('getaddrinfo ENOTFOUND nowhere.example')).toBe(
			'server nowhere.example nebyl nalezen'
		);
		expect(localizeServerMessage('connect ECONNREFUSED 192.0.2.1:443')).toBe('server odmítl spojení');
		expect(localizeServerMessage('HTTP 500')).toBe('HTTP 500');
	});

	it('leaves a field without a name of its own as the API calls it', () => {
		expect(localizeServerMessage('sortOrder must be an integer number')).toBe(
			'sortOrder: musí být celé číslo'
		);
		expect(localizeServerMessage('constructor must be a string')).toBe('constructor: musí být text');
	});
});
