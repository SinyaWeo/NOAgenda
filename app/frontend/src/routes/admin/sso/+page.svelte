<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import SsoProviderForm from '#lib/components/sso/SsoProviderForm.svelte';
	import { apiDeleteAuth, apiGetAuth } from '#lib/api.js';
	import { loadAppConfig } from '#lib/appConfig.svelte.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { AdminSsoProvider } from '#lib/types-misc.js';
	import { Alert, Button, Card } from 'flowbite-svelte';
	import { onMount } from 'svelte';

	let providers = $state<AdminSsoProvider[]>([]);
	let redirectUri = $state('');
	let pluginOn = $state(true);
	let loading = $state(true);
	let error = $state('');
	/** The open form: a provider being edited, 'new', or none. */
	let editing = $state<AdminSsoProvider | 'new' | null>(null);
	let copied = $state(false);

	onMount(async () => {
		try {
			const [list, plugins] = await Promise.all([
				apiGetAuth<{ redirectUri: string; providers: AdminSsoProvider[] }>('/admin/sso/providers'),
				apiGetAuth<{ key: string; enabled: boolean }[]>('/admin/plugins')
			]);
			providers = list.providers;
			redirectUri = list.redirectUri;
			pluginOn = plugins.some((p) => p.key === 'sso' && p.enabled);
		} catch (e) {
			error = errMessage(e);
		} finally {
			loading = false;
		}
	});

	function saved(p: AdminSsoProvider) {
		const i = providers.findIndex((x) => x.id === p.id);
		providers = i >= 0 ? providers.map((x) => (x.id === p.id ? p : x)) : [...providers, p];
		providers.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
		editing = null;
		showToast(t('admin.sso.saved', { name: p.name }));
		void loadAppConfig(); // the sign-in buttons
	}

	async function remove(p: AdminSsoProvider) {
		if (
			!(await confirmDialog(t('admin.sso.confirmDelete', { name: p.name }), {
				confirmLabel: t('common.delete')
			}))
		)
			return;
		try {
			await apiDeleteAuth(`/admin/sso/providers/${p.id}`);
			providers = providers.filter((x) => x.id !== p.id);
			showToast(t('admin.sso.deleted', { name: p.name }));
			void loadAppConfig();
		} catch (e) {
			error = errMessage(e);
		}
	}

	async function copyRedirect() {
		try {
			await navigator.clipboard.writeText(redirectUri);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			// The address stays selectable on the page.
		}
	}
</script>

<svelte:head>
	<title>{t('admin.sso.pageTitle')}</title>
</svelte:head>

<div class="max-w-3xl space-y-4">
	<PageHeader title={t('admin.sso.title')} back={{ href: '/admin', label: t('admin.back') }} />
	<p class="text-sm text-gray-600 dark:text-gray-300 m-0">{t('admin.sso.intro')}</p>

	{#if error}<Alert color="red">{error}</Alert>{/if}

	{#if loading}
		<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
	{:else}
		{#if !pluginOn}
			<Alert color="yellow" data-testid="sso-plugin-off">
				{t('admin.sso.pluginOff')}
				<a href="/admin/plugins" class="underline">{t('admin.sso.pluginLink')}</a>
			</Alert>
		{/if}

		<Card class="max-w-none space-y-2">
			<p class="text-sm font-medium text-gray-900 dark:text-white m-0">{t('admin.sso.redirectUri')}</p>
			<div class="flex flex-wrap items-center gap-2">
				<code
					class="text-xs break-all bg-gray-50 dark:bg-gray-800 rounded px-2 py-1"
					data-testid="sso-redirect-uri"
				>
					{redirectUri}
				</code>
				<Button size="xs" color="light" onclick={copyRedirect}>
					{copied ? t('admin.sso.copied') : t('admin.sso.copy')}
				</Button>
			</div>
			<p class="text-xs text-gray-500 dark:text-gray-400 m-0">{t('admin.sso.redirectUriHelp')}</p>
		</Card>

		{#if editing}
			{#key editing}
				<SsoProviderForm
					provider={editing === 'new' ? null : editing}
					onsaved={saved}
					oncancel={() => (editing = null)}
				/>
			{/key}
		{:else}
			<Button onclick={() => (editing = 'new')} data-testid="sso-add">{t('admin.sso.add')}</Button>
		{/if}

		{#if providers.length}
			<Card class="max-w-none p-0">
				<ul class="divide-y divide-gray-200 dark:divide-gray-700 m-0 p-0 list-none">
					{#each providers as p (p.id)}
						<li class="flex flex-wrap items-center justify-between gap-3 p-4">
							<div class="min-w-0">
								<p class="text-sm font-medium text-gray-900 dark:text-white m-0">
									{p.name}
									<span class="text-xs font-normal {p.enabled ? 'tone-green' : 'tone-gray'}">
										· {p.enabled ? t('admin.sso.status.on') : t('admin.sso.status.off')}
									</span>
								</p>
								<p class="text-xs text-gray-500 dark:text-gray-400 m-0 break-all">{p.issuer}</p>
								<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
									{p.linkByEmail ? t('admin.sso.linkByEmailOn') : t('admin.sso.linkByEmailOff')}
									{#if p.allowedDomains}· {t('admin.sso.onlyDomains', {
											domains: p.allowedDomains.split(',').join(', ')
										})}{/if}
								</p>
							</div>
							<div class="flex gap-2">
								<Button size="xs" color="light" onclick={() => (editing = p)}>{t('common.edit')}</Button>
								<Button size="xs" color="red" outline onclick={() => remove(p)}>{t('common.delete')}</Button>
							</div>
						</li>
					{/each}
				</ul>
			</Card>
		{:else if !editing}
			<p class="text-sm text-gray-500 dark:text-gray-400">{t('admin.sso.empty')}</p>
		{/if}
	{/if}
</div>
