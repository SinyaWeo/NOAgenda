<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import SingleUserModeSection from '#lib/components/SingleUserModeSection.svelte';
	import { appName as sharedAppName, DEFAULT_APP_NAME } from '#lib/appName.svelte.js';
	import { demoMode, mcpServer, publicShareLinks as sharedPublicShareLinks } from '#lib/appConfig.svelte.js';
	import { onMount } from 'svelte';
	import { t } from '#lib/i18n/index.js';
	import { apiGetAuth, apiPatchAuth } from '#lib/api.js';
	import { changedFields } from '#lib/changed-fields.js';
	import { errMessage } from '#lib/errors.js';
	import { Alert, Button, Input, Label, Toggle } from 'flowbite-svelte';

	let error = $state('');
	let success = $state('');
	let saving = $state(false);

	/** The switches and the name as they are in the form; null until loaded, so nothing is saved over what is there. */
	let form = $state<ReturnType<typeof formOf> | null>(null);
	/** The same as last loaded or saved: only what differs from it is sent. */
	let saved = $state.raw<ReturnType<typeof formOf> | null>(null);

	const formOf = (data: Record<string, string>) => ({
		appName: data['appName'] ?? DEFAULT_APP_NAME,
		allowRegistration: (data['allowRegistration'] ?? 'true') === 'true',
		requireAdminMfa: data['requireAdminMfa'] === 'true',
		publicShareLinks: data['publicShareLinks'] !== 'false',
		mcpEnabled: data['mcpEnabled'] !== 'false'
	});

	// The notice has two inline <code> names; the translation holds placeholders, split here so word order can differ.
	const ENABLED = '\u0001';
	const INVITE = '\u0002';
	const noticeParts = $derived(
		t('admin.settings.notice', { enabled: ENABLED, inviteCode: INVITE }).split(/([\u0001\u0002])/)
	);

	onMount(async () => {
		try {
			const data = await apiGetAuth<Record<string, string>>('/admin/settings');
			saved = formOf(data);
			form = formOf(data);
		} catch (_) {
			error = t('admin.settings.loadFailed');
		}
	});

	async function save() {
		if (!form || !saved || saving) return;
		const now = $state.snapshot(form);
		const changed = changedFields(saved, now);
		saving = true;
		error = '';
		success = '';
		try {
			if (Object.keys(changed).length)
				await apiPatchAuth(
					'/admin/settings',
					Object.fromEntries(Object.entries(changed).map(([key, value]) => [key, String(value)]))
				);
			saved = now;
			if (changed.appName !== undefined) sharedAppName.current = now.appName.trim() || DEFAULT_APP_NAME;
			if (changed.publicShareLinks !== undefined) sharedPublicShareLinks.current = now.publicShareLinks;
			if (changed.mcpEnabled !== undefined) mcpServer.current = now.mcpEnabled && !demoMode.current;
			success = t('admin.settings.saved');
		} catch (e: unknown) {
			error = errMessage(e, t('admin.settings.saveFailed'));
		} finally {
			saving = false;
		}
	}
</script>

<div class="max-w-xl">
	<PageHeader title={t('admin.settings.title')} back={{ href: '/admin', label: t('admin.back') }} />

	<Alert color="yellow" class="mb-4">
		{#each noticeParts as part, i (i)}{#if part === ENABLED}<code>
					REGISTRATION_ENABLED
				</code>{:else if part === INVITE}<code>REGISTRATION_INVITE_CODE</code>{:else}{part}{/if}{/each}
	</Alert>
	{#if error}
		<Alert color="red" class="mb-4">{error}</Alert>
	{/if}
	{#if success}
		<Alert color="green" class="mb-4">{success}</Alert>
	{/if}

	{#if form}
		<form
			onsubmit={(e) => {
				e.preventDefault();
				void save();
			}}
			class="flex flex-col gap-5"
		>
			<div>
				<Label for="app-name" class="mb-1">{t('admin.settings.appName')}</Label>
				<Input id="app-name" bind:value={form.appName} placeholder={DEFAULT_APP_NAME} maxlength={60} />
			</div>
			<div class="flex items-center gap-3">
				<Toggle bind:checked={form.allowRegistration} class="text-sm text-gray-700 dark:text-gray-300">
					{t('admin.settings.allowRegistration')}
				</Toggle>
			</div>
			<div>
				<div class="flex items-center gap-3">
					<Toggle
						bind:checked={form.requireAdminMfa}
						data-testid="require-admin-mfa"
						class="text-sm text-gray-700 dark:text-gray-300"
					>
						{t('admin.settings.requireAdminMfa')}
					</Toggle>
				</div>
				<p class="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-0">
					{t('admin.settings.requireAdminMfaHint')}
				</p>
			</div>
			<div>
				<div class="flex items-center gap-3">
					<Toggle
						bind:checked={form.publicShareLinks}
						data-testid="public-share-links"
						class="text-sm text-gray-700 dark:text-gray-300"
					>
						{t('admin.settings.publicShareLinks')}
					</Toggle>
				</div>
				<p class="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-0">
					{t('admin.settings.publicShareLinksHint')}
				</p>
			</div>
			<div>
				<div class="flex items-center gap-3">
					<Toggle
						bind:checked={form.mcpEnabled}
						data-testid="mcp-enabled"
						class="text-sm text-gray-700 dark:text-gray-300"
					>
						{t('admin.settings.mcpEnabled')}
					</Toggle>
				</div>
				<p class="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-0">
					{t('admin.settings.mcpEnabledHint')}
				</p>
			</div>
			<Button type="submit" disabled={saving}>
				{saving ? t('common.saving') : t('admin.settings.save')}
			</Button>
		</form>
	{:else if !error}
		<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
	{/if}

	<SingleUserModeSection />
</div>
