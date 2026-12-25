<script lang="ts">
	import { Button, Card, Checkbox } from 'flowbite-svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { apiDeleteAuth, apiGetAuth, apiPostAuth, apiPutAuth } from '#lib/api.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { t, fmt, type MessageKey } from '#lib/i18n/index.js';
	import { localizeServerMessage } from '#lib/i18n/server-messages.js';
	import {
		ACCOUNT_POLL_MS,
		accountLinkPath,
		fieldChanges,
		missingFields,
		pluginDescription,
		pluginName
	} from '#lib/plugins.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { NOTIFICATION_TYPES, type NotificationType, type UserPlugin } from '#lib/types-misc.js';
	import PluginFields from './PluginFields.svelte';

	interface Props {
		plugin: UserPlugin;
		/** The server's new view after a change (the parent re-creates this card with it). */
		onupdated: (plugin: UserPlugin) => void;
	}
	let { plugin, onupdated }: Props = $props();

	function initialDraft(): Record<string, string> {
		return Object.fromEntries(plugin.fields.map((f) => [f.key, f.kind === 'secret' ? '' : (f.value ?? '')]));
	}
	let draft = $state(initialDraft());
	const cleared = new SvelteSet<string>();
	const types = new SvelteSet<NotificationType>(initialTypes());
	let enabled = $state(initialEnabled());
	let busy = $state(false);

	function initialTypes(): NotificationType[] {
		return plugin.types;
	}
	function initialEnabled(): boolean {
		// A channel that was never set up is meant to be used once its address is saved.
		return plugin.configured ? plugin.enabled : true;
	}

	/** Typed or ticked and not saved yet: a test would go to the old address. */
	const dirty = $derived(
		Object.keys(fieldChanges(plugin.fields, draft, cleared)).length > 0 ||
			enabled !== initialEnabled() ||
			types.size !== plugin.types.length ||
			plugin.types.some((ty) => !types.has(ty))
	);

	const name = $derived(pluginName(plugin));
	/** Can deliver: either it has no linked account, or the account is connected. */
	const linked = $derived(!plugin.account || plugin.account.connected);

	/** A one-time connect link the user still has to open in the other app. */
	let pending = $state<{ url: string; expiresAt: number } | null>(null);
	let linkExpired = $state(false);

	async function connect() {
		busy = true;
		try {
			const r = await apiPostAuth<{ url: string; expiresAt: string }>(accountLinkPath(plugin.key), {});
			pending = { url: r.url, expiresAt: Date.parse(r.expiresAt) };
			linkExpired = false;
		} catch (err: unknown) {
			showToast(errMessage(err, t('plugins.saveFailed')), 'error');
		} finally {
			busy = false;
		}
	}

	// While a link is out, look every few seconds whether the user pressed Start on the other side.
	$effect(() => {
		if (!pending) return;
		const until = pending.expiresAt;
		let checking = false;
		const timer = setInterval(async () => {
			if (Date.now() > until) {
				pending = null;
				linkExpired = true;
				return;
			}
			if (checking) return;
			checking = true;
			try {
				const fresh = (await apiGetAuth<UserPlugin[]>('/user/plugins')).find((p) => p.key === plugin.key);
				if (fresh?.account?.connected) {
					pending = null;
					showToast(t('plugins.channels.nowConnected', { name }));
					onupdated(fresh);
				}
			} catch {
				// Keep waiting; a passing network error must not end the wait.
			} finally {
				checking = false;
			}
		}, ACCOUNT_POLL_MS);
		return () => clearInterval(timer);
	});

	async function save(e: SubmitEvent) {
		e.preventDefault();
		const missing = missingFields(plugin.key, plugin.fields, draft, cleared);
		if (enabled && missing.length) {
			showToast(t('errors.server.pluginFillIn', { fields: missing.join(', ') }), 'error');
			return;
		}
		busy = true;
		try {
			const changes = fieldChanges(plugin.fields, draft, cleared);
			const updated = await apiPutAuth<UserPlugin>(`/user/plugins/${plugin.key}`, {
				enabled,
				types: NOTIFICATION_TYPES.filter((ty) => types.has(ty)),
				...(Object.keys(changes).length ? { settings: changes } : {})
			});
			showToast(t('plugins.saved'));
			onupdated(updated);
		} catch (err: unknown) {
			showToast(errMessage(err, t('plugins.saveFailed')), 'error');
		} finally {
			busy = false;
		}
	}

	async function test() {
		busy = true;
		try {
			const r = await apiPostAuth<{ ok: boolean; error: string | null }>(
				`/user/plugins/${plugin.key}/test`,
				{}
			);
			if (r.ok) showToast(t('plugins.channels.testOk'));
			else
				showToast(t('plugins.channels.testFailed', { error: localizeServerMessage(r.error ?? '') }), 'error');
			// The test may have found the account gone (a blocked bot): show what the server has now.
			const fresh = (await apiGetAuth<UserPlugin[]>('/user/plugins')).find((p) => p.key === plugin.key);
			if (fresh) onupdated(fresh);
		} catch (err: unknown) {
			showToast(errMessage(err, t('plugins.saveFailed')), 'error');
		} finally {
			busy = false;
		}
	}

	async function disconnect() {
		if (
			!(await confirmDialog(
				t(
					plugin.account ? 'plugins.channels.confirmDisconnectAccount' : 'plugins.channels.confirmDisconnect',
					{
						name
					}
				),
				{
					confirmLabel: t('plugins.channels.disconnect')
				}
			))
		)
			return;
		busy = true;
		try {
			await apiDeleteAuth(`/user/plugins/${plugin.key}`);
			showToast(t('plugins.channels.disconnected', { name }));
			onupdated({
				...plugin,
				configured: false,
				enabled: false,
				suspendedAt: null,
				types: [...NOTIFICATION_TYPES],
				lastDeliveryAt: null,
				lastError: null,
				droppedAt: null,
				account: plugin.account ? { connected: false, label: null } : null,
				fields: plugin.fields.map((f) => ({
					...f,
					value: f.kind === 'secret' ? null : (f.default ?? null),
					isSet: false
				}))
			});
		} catch (err: unknown) {
			showToast(errMessage(err, t('plugins.saveFailed')), 'error');
		} finally {
			busy = false;
		}
	}
</script>

<Card class="max-w-none" data-testid="channel-{plugin.key}">
	<h2 class="text-lg font-semibold text-gray-900 dark:text-white m-0">{name}</h2>
	<p class="text-sm text-gray-600 dark:text-gray-300 mt-1 mb-0">{pluginDescription(plugin)}</p>

	{#if plugin.suspendedAt}
		<p class="text-sm mt-4 mb-0 tone-red" data-testid="channel-{plugin.key}-suspended">
			{t(plugin.account ? 'plugins.channels.suspendedAccount' : 'plugins.channels.suspended', {
				date: fmt.dateTime(plugin.suspendedAt)
			})}
		</p>
	{/if}

	{#if plugin.account}
		<div class="flex flex-col gap-2 mt-4" data-testid="channel-{plugin.key}-account">
			{#if plugin.account.connected}
				<p class="text-sm m-0 tone-green">
					{plugin.account.label
						? t('plugins.channels.connectedAs', { label: plugin.account.label })
						: t('plugins.channels.connectedNoLabel')}
				</p>
			{:else}
				<p class="text-sm text-gray-600 dark:text-gray-300 m-0">{t('plugins.channels.notConnected')}</p>
				{#if pending}
					<p class="text-sm text-gray-600 dark:text-gray-300 m-0" role="status">
						{t('plugins.channels.waiting')}
					</p>
					<div>
						<Button size="sm" href={pending.url} target="_blank" rel="noopener noreferrer">
							{t('plugins.channels.openLink')}
						</Button>
					</div>
				{:else}
					{#if linkExpired}
						<p class="text-sm m-0 tone-red" role="status">{t('plugins.channels.linkExpired')}</p>
					{/if}
					<div>
						<Button size="sm" disabled={busy} onclick={connect}>
							{t('plugins.channels.connect', { name })}
						</Button>
					</div>
				{/if}
			{/if}
		</div>
	{/if}

	{#if linked || plugin.configured}
		<form class="flex flex-col gap-4 mt-4" onsubmit={save}>
			{#if linked}
				<Checkbox bind:checked={enabled} disabled={busy}>{t('plugins.channels.on')}</Checkbox>
			{/if}

			<PluginFields
				plugin={plugin.key}
				fields={plugin.fields}
				bind:draft
				{cleared}
				idPrefix="channel-{plugin.key}"
				disabled={busy}
			/>

			{#if plugin.isChannel && linked}
				<fieldset class="m-0 p-0 border-0">
					<legend class="text-sm font-medium text-gray-900 dark:text-white mb-2">
						{t('plugins.channels.types')}
					</legend>
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
						{#each NOTIFICATION_TYPES as ty (ty)}
							<Checkbox
								checked={types.has(ty)}
								disabled={busy}
								onchange={(e) => ((e.target as HTMLInputElement).checked ? types.add(ty) : types.delete(ty))}
							>
								{t(`plugins.type.${ty}` as MessageKey)}
							</Checkbox>
						{/each}
					</div>
				</fieldset>
			{/if}

			{#if plugin.lastDeliveryAt}
				<p class="text-xs m-0 {plugin.lastError ? 'tone-red' : 'tone-green'}">
					{plugin.lastError
						? t('plugins.channels.lastError', {
								when: fmt.dateTime(plugin.lastDeliveryAt),
								error: localizeServerMessage(plugin.lastError)
							})
						: t('plugins.channels.lastOk', { when: fmt.dateTime(plugin.lastDeliveryAt) })}
				</p>
			{/if}

			{#if plugin.droppedAt}
				<p class="text-xs m-0 tone-yellow" data-testid="channel-dropped">
					{t('plugins.channels.dropped', { date: fmt.dateTime(plugin.droppedAt) })}
				</p>
			{/if}

			{#if dirty && plugin.configured && plugin.isChannel && linked}
				<p id="channel-{plugin.key}-unsaved" class="text-xs m-0 text-gray-500 dark:text-gray-400">
					{t('plugins.channels.testUnsaved')}
				</p>
			{/if}

			<div class="flex flex-wrap gap-2 pt-3 border-t border-gray-100 dark:border-gray-700">
				{#if linked}
					<Button type="submit" size="sm" disabled={busy}>
						{busy ? t('plugins.saving') : t('plugins.save')}
					</Button>
				{/if}
				{#if plugin.configured && plugin.isChannel && linked}
					<Button
						type="button"
						size="sm"
						color="light"
						disabled={busy || dirty}
						aria-describedby={dirty ? `channel-${plugin.key}-unsaved` : undefined}
						onclick={test}
					>
						{t('plugins.channels.test')}
					</Button>
				{/if}
				{#if plugin.configured}
					<Button
						type="button"
						size="sm"
						color="light"
						class="sm:ml-auto"
						disabled={busy}
						onclick={disconnect}
					>
						{t('plugins.channels.disconnect')}
					</Button>
				{/if}
			</div>
		</form>
	{/if}
</Card>
