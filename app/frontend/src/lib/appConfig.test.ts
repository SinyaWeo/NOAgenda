import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn();
vi.mock('./api', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));

import {
	isMultiUserPage,
	loadAppConfig,
	mailEnabled,
	singleUserMode,
	ssoProviders
} from './appConfig.svelte';

const answer = (body: unknown, ok = true) => ({ ok, json: async () => body });

describe('loadAppConfig', () => {
	beforeEach(() => {
		apiFetch.mockReset();
		singleUserMode.current = false;
	});

	it('takes the single sign-on buttons from /auth/config', async () => {
		apiFetch.mockResolvedValue(answer({ ssoProviders: [{ slug: 'google', name: 'Google' }] }));
		await loadAppConfig();
		expect(ssoProviders.current).toEqual([{ slug: 'google', name: 'Google' }]);
		apiFetch.mockResolvedValue(answer({}));
		await loadAppConfig();
		expect(ssoProviders.current).toEqual([]);
	});

	it('takes single-user mode from /auth/config', async () => {
		apiFetch.mockResolvedValue(answer({ singleUserMode: true }));
		await loadAppConfig();
		expect(apiFetch).toHaveBeenCalledWith('/auth/config');
		expect(singleUserMode.current).toBe(true);
	});

	it('takes from /auth/config whether the server can send email', async () => {
		apiFetch.mockResolvedValue(answer({ mailEnabled: false }));
		await loadAppConfig();
		expect(mailEnabled.current).toBe(false);
		apiFetch.mockResolvedValue(answer({ mailEnabled: true }));
		await loadAppConfig();
		expect(mailEnabled.current).toBe(true);
	});

	it('stays in multi-user mode when the flag is missing or the call fails', async () => {
		apiFetch.mockResolvedValue(answer({}));
		await loadAppConfig();
		expect(singleUserMode.current).toBe(false);
		apiFetch.mockResolvedValue(answer({ singleUserMode: true }, false));
		await loadAppConfig();
		expect(singleUserMode.current).toBe(false);
		apiFetch.mockRejectedValue(new Error('offline'));
		await loadAppConfig();
		expect(singleUserMode.current).toBe(false);
	});
});

describe('isMultiUserPage', () => {
	it.each(['/teams', '/teams/3', '/teams/new', '/admin/teams', '/projects/5/settings/share'])('%s is', (p) =>
		expect(isMultiUserPage(p)).toBe(true)
	);
	it.each(['/teamsx', '/tasks', '/admin/users', '/projects/5/settings/activity', '/projects/share'])(
		'%s is not',
		(p) => expect(isMultiUserPage(p)).toBe(false)
	);
});
