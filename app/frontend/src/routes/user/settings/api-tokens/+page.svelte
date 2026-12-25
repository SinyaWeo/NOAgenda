<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { t, fmt } from '#lib/i18n/index.js';
	import { onMount } from 'svelte';
	import { browser } from '$app/env';
	import { page } from '$app/state';
	import { API_BASE, apiGetAuth, apiPostAuth, apiPutAuth, apiDeleteAuth } from '#lib/api.js';
	import { Alert, Button, Card, Input, Label } from 'flowbite-svelte';
	import { ApiKeyOutline } from 'flowbite-svelte-icons';
	import { mcpServer } from '#lib/appConfig.svelte.js';
	import { userTimeZone } from '#lib/auth.svelte.js';
	import ShownOnce from '#lib/components/ShownOnce.svelte';
	import { onceShown } from '#lib/once-shown.svelte.js';
	import { expiryFromDay, expiryRange } from '#lib/share-links.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { showToast } from '#lib/toast.svelte.js';
	import TokenAccessFields from '#lib/components/TokenAccessFields.svelte';
	import TokenUndoDialog from '#lib/components/TokenUndoDialog.svelte';
	import {
		changeLimitValue,
		isEmptyAccess,
		newTokenAccess,
		tokenAccessOf,
		tokenAccessPayload,
		type TokenAccessForm
	} from '#lib/token-access.js';
	import type { ApiTokenInfo, TokenGrant, TokenProjectOption, TokenScope } from '#lib/types.js';
	import type { CreatedApiToken } from '#lib/types-misc.js';

	const SCOPE_TONES: Record<TokenScope, string> = {
		read: 'tone-gray',
		add: 'tone-blue',
		write: 'tone-yellow',
		archive: 'tone-yellow',
		delete: 'tone-red'
	};

	let tokens = $state<ApiTokenInfo[]>([]);
	let loading = $state(true);
	let error = $state('');
	let newTokenName = $state('');
	let newTokenExpiry = $state('');
	let newAccess = $state<TokenAccessForm>(newTokenAccess());
	let projectOptions = $state<TokenProjectOption[]>([]);
	/** The token whose access is being changed, with the form's values. */
	let editing = $state<{ id: number; access: TokenAccessForm; saving: boolean } | null>(null);
	/** New tokens, shown once. */
	const created = onceShown();
	let creating = $state(false);
	const expiry = $derived(expiryRange(userTimeZone()));
	const expired = (token: ApiTokenInfo) => !!token.expiresAt && new Date(token.expiresAt) <= new Date();
	/** The token whose changes are being undone (its dialog is open). */
	let undoing = $state<{ id: number; name: string } | null>(null);

	/** Nothing chosen, or a change limit that is not a whole number in range: the API would refuse it. */
	const cannotSave = (access: TokenAccessForm) =>
		isEmptyAccess(access) || changeLimitValue(access.changeLimit) === undefined;

	// The API may be served from this site (`/api`) or from an address of its own.
	let mcpUrl = $derived(browser ? new URL(`${API_BASE}/mcp`, page.url.origin).href : '');

	async function copyMcpUrl() {
		try {
			await navigator.clipboard.writeText(mcpUrl);
			showToast(t('settings.mcp.copied'));
		} catch {
			// Clipboard blocked: the address stays visible and selectable.
		}
	}

	function expiresText(v: string | null | undefined): string {
		return v ? fmt.date(v) : t('settings.tokens.never');
	}

	async function loadTokens() {
		tokens = await apiGetAuth<ApiTokenInfo[]>('/tokens');
	}

	/** What a limited token may do, one line per place. */
	function grantLines(token: ApiTokenInfo): { key: string; text: string }[] {
		const access = (g: TokenGrant) => {
			const name = t(`settings.tokens.scope.${g.scope}`);
			return g.comment ? t('settings.tokens.withComments', { access: name }) : name;
		};
		const line = (key: string, name: string, g: TokenGrant) => ({
			key,
			text: t('settings.tokens.grant', { name, access: access(g) })
		});
		return [
			...token.projects.map((p) => line(`p${p.projectId}`, p.name ?? t('settings.tokens.projectGone'), p)),
			...(token.personal ? [line('personal', t('settings.tokens.personal'), token.personal)] : []),
			...(token.ideas
				? [line('ideas', t('settings.tokens.ideas'), { scope: token.ideas, comment: false })]
				: [])
		];
	}

	onMount(async () => {
		try {
			[, projectOptions] = await Promise.all([
				loadTokens(),
				apiGetAuth<TokenProjectOption[]>('/tokens/projects')
			]);
		} catch (e: unknown) {
			error = errMessage(e);
		} finally {
			loading = false;
		}
	});

	async function createToken(e: Event) {
		e.preventDefault();
		if (creating) return;
		creating = true;
		try {
			const expiresAt = expiryFromDay(newTokenExpiry, userTimeZone());
			const result = await created.make(() =>
				apiPostAuth<CreatedApiToken>('/tokens', {
					name: newTokenName,
					...tokenAccessPayload(newAccess),
					expiresAt
				})
			);
			created.add({
				id: result.id,
				title: t('settings.tokens.created', { name: result.name }),
				value: result.rawToken
			});
			newTokenName = '';
			newTokenExpiry = '';
			newAccess = newTokenAccess();
			await loadTokens();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		} finally {
			creating = false;
		}
	}

	async function saveAccess(e: Event) {
		e.preventDefault();
		if (!editing) return;
		editing.saving = true;
		try {
			await apiPutAuth(`/tokens/${editing.id}/access`, tokenAccessPayload(editing.access));
			editing = null;
			showToast(t('settings.tokens.saved'));
			await loadTokens();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
			if (editing) editing.saving = false;
		}
	}

	async function resumeToken(id: number) {
		try {
			await apiPostAuth(`/tokens/${id}/resume`, {});
			showToast(t('settings.tokens.resumed'));
			await loadTokens();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}

	async function deleteToken(token: ApiTokenInfo) {
		if (!(await confirmDialog(t('settings.tokens.confirmDelete', { name: token.name })))) return;
		try {
			await apiDeleteAuth(`/tokens/${token.id}`);
			created.remove(token.id);
			await loadTokens();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}
</script>

<PageHeader title={t('settings.tokens.title')} back={{ href: '/user/settings', label: t('settings.back') }} />

<!-- Same width as the dashboard's notes card: full width, half from lg up. -->
<div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
	<div class="min-w-0">
		{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}
		{#each created.items as item (item.id)}
			<ShownOnce
				title={item.title}
				value={item.value}
				copyLabel={t('settings.tokens.copy')}
				copiedText={t('settings.tokens.copied')}
				testid="token-value"
				oncopied={() => created.copied(item.id)}
			/>
		{/each}

		<Card class="max-w-none mb-4">
			<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-3">
				{t('settings.tokens.createTitle')}
			</h2>
			<form onsubmit={createToken} class="flex flex-wrap gap-3 items-end">
				<div class="flex-1 min-w-40">
					<Label for="token-name" class="mb-1">{t('settings.tokens.name')}</Label>
					<Input
						id="token-name"
						type="text"
						bind:value={newTokenName}
						placeholder={t('settings.tokens.namePlaceholder')}
						maxlength={60}
						required
					/>
				</div>
				<div>
					<Label for="token-expiry" class="mb-1">
						{t('settings.tokens.expiry')}
						<span class="text-xs text-gray-500 dark:text-gray-400">({t('common.optional')})</span>
					</Label>
					<Input
						id="token-expiry"
						type="date"
						min={expiry.min}
						max={expiry.max}
						bind:value={newTokenExpiry}
					/>
				</div>
				<div class="basis-full">
					<TokenAccessFields bind:access={newAccess} options={projectOptions} />
				</div>
				<Button type="submit" disabled={creating || cannotSave(newAccess)}>{t('common.create')}</Button>
			</form>
			<p class="text-xs text-gray-500 dark:text-gray-400 mt-3 mb-0">{t('settings.tokens.nameHint')}</p>
			<p class="text-xs text-gray-500 dark:text-gray-400 mt-2 mb-0">
				{t('settings.tokens.limits')}
			</p>
		</Card>

		{#if loading}
			<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
		{:else if tokens.length}
			<Card class="max-w-none p-0 overflow-hidden">
				{#each tokens as token, i (token.id)}
					<div
						class="flex flex-wrap items-center gap-3 px-4 py-3 {i < tokens.length - 1
							? 'border-b border-gray-100 dark:border-gray-700'
							: ''}"
					>
						<div class="flex-1 min-w-40">
							<p class="font-bold text-sm text-gray-900 dark:text-white m-0">
								{token.name}
								<span
									class="ml-2 align-middle text-xs font-medium {token.scope
										? SCOPE_TONES[token.scope]
										: 'tone-green'}"
									data-testid="token-scope"
								>
									{token.scope
										? t(`settings.tokens.scope.${token.scope}`)
										: t('settings.tokens.badge.limited')}
								</span>
								{#if expired(token)}
									<span class="ml-2 align-middle text-xs font-medium tone-red" data-testid="token-expired">
										{t('settings.tokens.expired')}
									</span>
								{/if}
								{#if token.suspendedAt}
									<span class="ml-2 align-middle text-xs font-medium tone-red" data-testid="token-suspended">
										{t('settings.tokens.suspended')}
									</span>
								{:else if token.pausedAt}
									<span class="ml-2 align-middle text-xs font-medium tone-red" data-testid="token-paused">
										{t('settings.tokens.paused')}
									</span>
								{/if}
							</p>
							{#if token.suspendedAt}
								<p class="text-xs text-gray-700 dark:text-gray-300 my-1">
									{t('settings.tokens.suspendedHint', { date: fmt.dateTime(token.suspendedAt) })}
								</p>
							{:else if token.pausedAt}
								<p class="text-xs text-gray-700 dark:text-gray-300 my-1">
									{t('settings.tokens.pausedHint', { date: fmt.dateTime(token.pausedAt) })}
								</p>
							{/if}
							{#if token.limited}
								<ul class="text-xs text-gray-700 dark:text-gray-300 my-1" data-testid="token-grants">
									{#each grantLines(token) as line (line.key)}
										<li>{line.text}</li>
									{:else}
										<li>{t('settings.tokens.nothing')}</li>
									{/each}
								</ul>
							{/if}
							<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
								{token.lastUsedAt
									? t('settings.tokens.metaUsed', {
											created: fmt.date(token.createdAt),
											expires: expiresText(token.expiresAt),
											used: fmt.date(token.lastUsedAt)
										})
									: t('settings.tokens.meta', {
											created: fmt.date(token.createdAt),
											expires: expiresText(token.expiresAt)
										})}
								·
								{token.effectiveChangeLimit
									? t('settings.tokens.changeLimitShown', { count: token.effectiveChangeLimit })
									: t('settings.tokens.changeLimitNone')}
							</p>
							<p class="text-xs text-gray-500 dark:text-gray-400 m-0" data-testid="token-approvals">
								{token.approvalKinds.length
									? t('settings.tokens.asksBefore', {
											kinds: token.approvalKinds
												.map((k) => t(`settings.tokens.approvalShort.${k}`))
												.join(', ')
										})
									: t('settings.tokens.asksNothing')}
							</p>
						</div>
						{#if token.suspendedAt || token.pausedAt}
							<Button size="sm" onclick={() => resumeToken(token.id)}>{t('settings.tokens.resume')}</Button>
						{/if}
						<Button
							size="sm"
							color="alternative"
							aria-label={t('settings.tokens.undoOf', { name: token.name })}
							onclick={() => (undoing = { id: token.id, name: token.name })}
						>
							{t('settings.tokens.undo')}
						</Button>
						<Button
							size="sm"
							color="alternative"
							aria-label={t('settings.tokens.editAccessOf', { name: token.name })}
							onclick={() => (editing = { id: token.id, access: tokenAccessOf(token), saving: false })}
						>
							{t('settings.tokens.editAccess')}
						</Button>
						<Button size="sm" color="red" outline onclick={() => deleteToken(token)}>
							{t('common.delete')}
						</Button>
						{#if editing?.id === token.id}
							<form onsubmit={saveAccess} class="basis-full space-y-3 pt-2" data-testid="token-edit">
								<TokenAccessFields bind:access={editing.access} options={projectOptions} />
								<div class="flex gap-2">
									<Button type="submit" size="sm" disabled={editing.saving || cannotSave(editing.access)}>
										{t('common.save')}
									</Button>
									<Button size="sm" color="alternative" onclick={() => (editing = null)}>
										{t('common.cancel')}
									</Button>
								</div>
							</form>
						{/if}
					</div>
				{/each}
			</Card>
		{:else}
			<div class="text-center py-10 text-gray-500 dark:text-gray-400">
				<ApiKeyOutline class="w-10 h-10 mx-auto mb-2" />
				<p>{t('settings.tokens.empty')}</p>
			</div>
		{/if}
	</div>

	{#if mcpServer.current}
		<Card class="max-w-none self-start" data-testid="mcp-card">
			<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-3">
				{t('settings.mcp.title')}
			</h2>
			<p class="text-sm text-gray-700 dark:text-gray-300 mb-3">{t('settings.mcp.intro')}</p>
			<div class="flex flex-wrap gap-3 items-end mb-4">
				<div class="flex-1 min-w-40">
					<Label for="mcp-url" class="mb-1">{t('settings.mcp.address')}</Label>
					<Input id="mcp-url" type="text" readonly value={mcpUrl} class="font-mono" />
				</div>
				<Button color="alternative" onclick={copyMcpUrl}>{t('settings.calendar.copy')}</Button>
			</div>
			<p class="text-sm text-gray-700 dark:text-gray-300 mb-1">{t('settings.mcp.auth')}</p>
			<code class="block break-all font-mono text-sm text-gray-900 dark:text-white mb-4">
				{t('settings.mcp.headerValue')}
			</code>
			<p class="text-xs text-gray-500 dark:text-gray-400 mb-0">{t('settings.mcp.scope')}</p>
		</Card>
	{/if}
</div>

{#if undoing}
	<TokenUndoDialog token={undoing} onclose={() => (undoing = null)} ondone={loadTokens} />
{/if}
