<script lang="ts">
	import { apiPatchAuth, apiPostAuth } from '#lib/api.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import { firstPlaceholder, SSO_PRESETS, type SsoPreset } from '#lib/ssoPresets.js';
	import type { AdminSsoProvider } from '#lib/types-misc.js';
	import { Alert, Button, Card, Helper, Input, Label, Toggle } from 'flowbite-svelte';
	import { tick } from 'svelte';

	/** Add an identity provider, or edit one (`provider`). The server checks the issuer before saving. */
	let {
		provider = null,
		onsaved,
		oncancel
	}: {
		provider?: AdminSsoProvider | null;
		onsaved: (saved: AdminSsoProvider) => void;
		oncancel: () => void;
	} = $props();

	/** The form starts from the provider it was opened for (the page re-creates it for another one). */
	function initialForm() {
		return {
			slug: provider?.slug ?? '',
			name: provider?.name ?? '',
			issuer: provider?.issuer ?? '',
			clientId: provider?.clientId ?? '',
			clientSecret: '',
			clearSecret: false,
			scopes: provider?.scopes ?? 'openid email profile',
			allowedDomains: provider?.allowedDomains?.split(',').join(', ') ?? '',
			linkByEmail: provider?.linkByEmail ?? false,
			enabled: provider?.enabled ?? true,
			sortOrder: provider?.sortOrder ?? 0
		};
	}
	let form = $state(initialForm());
	let busy = $state(false);
	let error = $state('');
	/** The preset the form was last filled from (its instructions are shown). */
	let preset = $state<SsoPreset | null>(null);

	/** Select the first `<placeholder>` of the issuer, so typing replaces it. */
	async function selectPlaceholder(): Promise<boolean> {
		const at = firstPlaceholder(form.issuer);
		if (!at) return false;
		await tick();
		const input = document.getElementById('sso-issuer');
		if (input instanceof HTMLInputElement) {
			input.focus();
			input.setSelectionRange(at.start, at.end);
		}
		return true;
	}

	/** Fill in what is the same for everyone using the provider; the client ID and secret stay as typed. */
	async function applyPreset(p: SsoPreset) {
		preset = p;
		error = '';
		form.name = p.name;
		form.slug = p.slug;
		form.issuer = p.issuer;
		form.scopes = p.scopes;
		form.linkByEmail = p.linkByEmail;
		await selectPlaceholder();
	}

	async function save(event: Event) {
		event.preventDefault();
		const at = firstPlaceholder(form.issuer);
		if (at) {
			error = t('admin.sso.preset.replacePlaceholder', { placeholder: form.issuer.slice(at.start, at.end) });
			await selectPlaceholder();
			return;
		}
		busy = true;
		error = '';
		const body: Record<string, unknown> = {
			slug: form.slug.trim(),
			name: form.name.trim(),
			issuer: form.issuer.trim(),
			clientId: form.clientId.trim(),
			scopes: form.scopes.trim(),
			allowedDomains: form.allowedDomains.trim(),
			linkByEmail: form.linkByEmail,
			enabled: form.enabled,
			sortOrder: Number(form.sortOrder) || 0
		};
		// Omitted = keep the saved secret; empty = remove it.
		if (form.clientSecret) body.clientSecret = form.clientSecret;
		else if (form.clearSecret || !provider) body.clientSecret = '';
		try {
			const saved = provider
				? await apiPatchAuth<AdminSsoProvider>(`/admin/sso/providers/${provider.id}`, body)
				: await apiPostAuth<AdminSsoProvider>('/admin/sso/providers', body);
			onsaved(saved);
		} catch (e) {
			error = errMessage(e);
		} finally {
			busy = false;
		}
	}
</script>

<Card class="max-w-none">
	<form onsubmit={save} class="flex flex-col gap-4" data-testid="sso-provider-form">
		<h2 class="text-base font-semibold text-gray-900 dark:text-white m-0">
			{provider ? t('admin.sso.form.editTitle', { name: provider.name }) : t('admin.sso.form.addTitle')}
		</h2>
		{#if error}<Alert color="red">{error}</Alert>{/if}

		{#if !provider}
			<div class="space-y-2" data-testid="sso-presets">
				<p class="text-sm text-gray-600 dark:text-gray-300 m-0">{t('admin.sso.preset.title')}</p>
				<div class="flex flex-wrap gap-2">
					{#each SSO_PRESETS as p (p.key)}
						<Button
							size="xs"
							color={preset?.key === p.key ? 'primary' : 'light'}
							disabled={busy}
							onclick={() => applyPreset(p)}
						>
							{p.title}
						</Button>
					{/each}
				</div>
				{#if preset}
					<p class="text-xs text-gray-600 dark:text-gray-300 m-0" data-testid="sso-preset-help">
						{t(preset.help)}
					</p>
				{/if}
			</div>
		{/if}

		<div class="grid gap-4 sm:grid-cols-2">
			<div>
				<Label for="sso-name" class="mb-1">{t('admin.sso.field.name')}</Label>
				<Input id="sso-name" bind:value={form.name} maxlength={60} required disabled={busy} />
				<Helper class="mt-1">{t('admin.sso.help.name')}</Helper>
			</div>
			<div>
				<Label for="sso-slug" class="mb-1">{t('admin.sso.field.slug')}</Label>
				<Input
					id="sso-slug"
					bind:value={form.slug}
					maxlength={40}
					pattern="[a-z0-9]([a-z0-9-]*[a-z0-9])?"
					required
					disabled={busy}
				/>
				<Helper class="mt-1">{t('admin.sso.help.slug')}</Helper>
			</div>
		</div>
		<div>
			<Label for="sso-issuer" class="mb-1">{t('admin.sso.field.issuer')}</Label>
			<Input
				id="sso-issuer"
				type="text"
				inputmode="url"
				autocomplete="off"
				spellcheck="false"
				bind:value={form.issuer}
				placeholder="https://accounts.google.com"
				maxlength={512}
				required
				disabled={busy}
			/>
			<Helper class="mt-1">{t('admin.sso.help.issuer')}</Helper>
		</div>
		<div class="grid gap-4 sm:grid-cols-2">
			<div>
				<Label for="sso-client-id" class="mb-1">{t('admin.sso.field.clientId')}</Label>
				<Input id="sso-client-id" bind:value={form.clientId} maxlength={255} required disabled={busy} />
			</div>
			<div>
				<Label for="sso-client-secret" class="mb-1">{t('admin.sso.field.clientSecret')}</Label>
				<Input
					id="sso-client-secret"
					type="password"
					autocomplete="off"
					bind:value={form.clientSecret}
					placeholder={provider?.hasClientSecret ? t('admin.sso.help.secretSet') : ''}
					maxlength={2048}
					disabled={busy || form.clearSecret}
				/>
				{#if provider?.hasClientSecret}
					<label class="flex items-center gap-2 mt-1 text-xs text-gray-600 dark:text-gray-300">
						<input
							type="checkbox"
							bind:checked={form.clearSecret}
							onchange={() => (form.clientSecret = '')}
							disabled={busy}
						/>
						{t('admin.sso.help.clearSecret')}
					</label>
				{:else}
					<Helper class="mt-1">{t('admin.sso.help.secretOptional')}</Helper>
				{/if}
			</div>
		</div>
		<div class="grid gap-4 sm:grid-cols-2">
			<div>
				<Label for="sso-scopes" class="mb-1">{t('admin.sso.field.scopes')}</Label>
				<Input id="sso-scopes" bind:value={form.scopes} maxlength={255} disabled={busy} />
			</div>
			<div>
				<Label for="sso-domains" class="mb-1">{t('admin.sso.field.allowedDomains')}</Label>
				<Input
					id="sso-domains"
					bind:value={form.allowedDomains}
					placeholder="example.com"
					maxlength={1024}
					disabled={busy}
				/>
				<Helper class="mt-1">{t('admin.sso.help.allowedDomains')}</Helper>
			</div>
		</div>
		<div>
			<Toggle bind:checked={form.linkByEmail} disabled={busy} data-testid="sso-link-by-email">
				{t('admin.sso.field.linkByEmail')}
			</Toggle>
			<Helper class="mt-1">{t('admin.sso.help.linkByEmail')}</Helper>
		</div>
		<div class="flex flex-wrap items-end gap-6">
			<Toggle bind:checked={form.enabled} disabled={busy}>{t('admin.sso.field.enabled')}</Toggle>
			<div class="w-28">
				<Label for="sso-order" class="mb-1">{t('admin.sso.field.sortOrder')}</Label>
				<Input id="sso-order" type="number" min={0} max={1000} bind:value={form.sortOrder} disabled={busy} />
			</div>
		</div>
		<div class="flex gap-2">
			<Button type="submit" disabled={busy}>{busy ? t('admin.sso.form.checking') : t('common.save')}</Button>
			<Button color="light" onclick={oncancel} disabled={busy}>{t('common.cancel')}</Button>
		</div>
	</form>
</Card>
