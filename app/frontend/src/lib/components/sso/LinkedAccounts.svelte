<script lang="ts">
	import { apiDeleteAuth, apiGetAuth } from '#lib/api.js';
	import { demoMode, ssoProviders } from '#lib/appConfig.svelte.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { fmt, t } from '#lib/i18n/index.js';
	import { startSso } from '#lib/sso.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { LinkedIdentity } from '#lib/types-misc.js';
	import { Alert, Button, Card } from 'flowbite-svelte';
	import { onMount } from 'svelte';

	/** The user's accounts at single sign-on providers: link one to sign in with it, or remove one. */
	let identities = $state<LinkedIdentity[]>([]);
	let loaded = $state(false);
	let error = $state('');
	let busy = $state<string | null>(null);

	const linkedSlugs = $derived(new Set(identities.map((i) => i.providerSlug)));
	const linkable = $derived(ssoProviders.current.filter((p) => !linkedSlugs.has(p.slug)));

	onMount(async () => {
		try {
			identities = await apiGetAuth<LinkedIdentity[]>('/user/identities');
		} catch (e) {
			error = errMessage(e);
		} finally {
			loaded = true;
		}
	});

	async function link(slug: string) {
		busy = slug;
		error = '';
		try {
			await startSso(slug, 'link', '/user/settings/security');
		} catch (e) {
			error = errMessage(e);
			busy = null;
		}
	}

	async function unlink(identity: LinkedIdentity) {
		const question = t('settings.identities.confirmUnlink', { provider: identity.providerName });
		if (!(await confirmDialog(question, { confirmLabel: t('settings.identities.unlink') }))) return;
		busy = `unlink-${identity.id}`;
		error = '';
		try {
			await apiDeleteAuth(`/user/identities/${identity.id}`);
			identities = identities.filter((i) => i.id !== identity.id);
			showToast(t('settings.identities.unlinked', { provider: identity.providerName }));
		} catch (e) {
			showToast(errMessage(e), 'error');
		} finally {
			busy = null;
		}
	}
</script>

{#if loaded && (identities.length || ssoProviders.current.length)}
	<Card class="max-w-none space-y-4" data-testid="linked-accounts">
		<div>
			<h2 class="text-base font-semibold text-gray-900 dark:text-white m-0">
				{t('settings.identities.title')}
			</h2>
			<p class="text-sm text-gray-600 dark:text-gray-300 mt-1 mb-0">{t('settings.identities.intro')}</p>
		</div>
		{#if error}<Alert color="red">{error}</Alert>{/if}

		{#if identities.length}
			<ul class="divide-y divide-gray-200 dark:divide-gray-700 m-0 p-0 list-none">
				{#each identities as identity (identity.id)}
					<li class="flex flex-wrap items-center justify-between gap-2 py-2">
						<div class="min-w-0">
							<p class="text-sm font-medium text-gray-900 dark:text-white m-0">
								{identity.providerName || t('settings.identities.unknownProvider')}
							</p>
							<p class="text-xs text-gray-500 dark:text-gray-400 m-0 break-all">
								{#if identity.email}{identity.email} ·
								{/if}{identity.lastLoginAt
									? t('settings.identities.lastUsed', { date: fmt.dateTime(identity.lastLoginAt) })
									: t('settings.identities.linkedOn', { date: fmt.date(identity.createdAt) })}
							</p>
						</div>
						{#if !demoMode.current}
							<Button size="xs" color="red" outline disabled={busy !== null} onclick={() => unlink(identity)}>
								{t('settings.identities.unlink')}
							</Button>
						{/if}
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('settings.identities.none')}</p>
		{/if}

		{#if linkable.length && !demoMode.current}
			<div class="flex flex-wrap gap-2">
				{#each linkable as provider (provider.slug)}
					<Button color="light" size="sm" disabled={busy !== null} onclick={() => link(provider.slug)}>
						{busy === provider.slug
							? t('auth.sso.redirecting')
							: t('settings.identities.link', { provider: provider.name })}
					</Button>
				{/each}
			</div>
		{/if}
		<p class="text-xs text-gray-500 dark:text-gray-400 m-0">{t('settings.identities.passwordHint')}</p>
	</Card>
{/if}
