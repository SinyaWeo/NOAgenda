<script lang="ts">
	import { Alert, Button, Input, Label } from 'flowbite-svelte';
	import { apiPostAuth } from '#lib/api.js';
	import { authSession } from '#lib/auth.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import { askBeforeLeaving } from '#lib/leave-guard.svelte.js';
	import QrCode from './QrCode.svelte';
	import RecoveryCodes from './RecoveryCodes.svelte';

	let {
		onfinished,
		onhold,
		replace = false,
		oncancel
	}: {
		/** 2FA is on (with the new app) and the user has acknowledged the recovery codes. */
		onfinished: () => void;
		/** True from the last step on: the recovery codes must not disappear before `onfinished`. */
		onhold?: (hold: boolean) => void;
		/** 2FA is on already: move it to another app. The old one works until the new one is confirmed. */
		replace?: boolean;
		oncancel?: () => void;
	} = $props();

	let step = $state<'password' | 'scan' | 'codes'>('password');
	let password = $state('');
	let code = $state('');
	/** What proves it is the owner, when `replace`: a code from the old app, or a recovery code. */
	let oldCode = $state('');
	/** The sealed new secret the last step hands back (`replace`). */
	let change = $state('');
	let secret = $state('');
	let uri = $state('');
	let recoveryCodes = $state<string[]>([]);
	let busy = $state(false);
	let error = $state('');

	// From here on the server may have switched already: the recovery codes come with the answer.
	askBeforeLeaving(() => (busy && step === 'scan' ? t('settings.security.codesComing') : null));

	/** The key in groups of four, easier to type into an app by hand. */
	const groupedSecret = $derived(secret.replace(/(.{4})/g, '$1 ').trim());

	async function start(e: Event) {
		e.preventDefault();
		if (busy || !password || (replace && !oldCode)) return;
		busy = true;
		error = '';
		try {
			const res = await apiPostAuth<{ secret: string; uri: string; change?: string }>(
				replace ? '/user/mfa/replace' : '/user/mfa/setup',
				replace ? { password, code: oldCode } : { password }
			);
			change = res.change ?? '';
			oldCode = '';
			secret = res.secret;
			uri = res.uri;
			password = '';
			step = 'scan';
		} catch (err: unknown) {
			error = errMessage(err);
		} finally {
			busy = false;
		}
	}

	async function enable(e: Event) {
		e.preventDefault();
		if (busy || !code) return;
		busy = true;
		error = '';
		onhold?.(true);
		try {
			const res = await apiPostAuth<{ recoveryCodes: string[] }>(
				replace ? '/user/mfa/replace/confirm' : '/user/mfa/enable',
				replace ? { change, code } : { code }
			);
			recoveryCodes = res.recoveryCodes;
			secret = '';
			uri = '';
			step = 'codes';
		} catch (err: unknown) {
			onhold?.(false);
			error = errMessage(err);
			code = '';
		} finally {
			busy = false;
		}
	}
</script>

{#snippet cancel()}
	{#if oncancel}
		<Button color="light" onclick={oncancel} disabled={busy}>{t('common.cancel')}</Button>
	{/if}
{/snippet}

<div class="space-y-4">
	{#if error}<Alert color="red">{error}</Alert>{/if}

	{#if step === 'password'}
		<form onsubmit={start} class="space-y-3">
			<p class="text-sm text-gray-600 dark:text-gray-300 m-0">
				{replace ? t('settings.security.replaceText') : t('settings.security.passwordStep')}
			</p>
			<!-- Lets password managers know which account the password is for. -->
			<input
				type="text"
				class="hidden"
				autocomplete="username"
				value={authSession.user?.username ?? ''}
				readonly
				tabindex="-1"
				aria-hidden="true"
			/>
			<div>
				<Label for="mfa-setup-password" class="mb-1">{t('common.field.password')}</Label>
				<Input
					id="mfa-setup-password"
					type="password"
					autocomplete="current-password"
					bind:value={password}
					disabled={busy}
					required
				/>
			</div>
			{#if replace}
				<div>
					<Label for="mfa-replace-code" class="mb-1">{t('settings.security.oldCode')}</Label>
					<Input
						id="mfa-replace-code"
						autocomplete="one-time-code"
						maxlength={32}
						bind:value={oldCode}
						disabled={busy}
						required
					/>
				</div>
			{/if}
			<div class="flex gap-2">
				<Button
					type="submit"
					disabled={busy || !password || (replace && !oldCode)}
					data-testid="mfa-setup-start"
				>
					{t('settings.security.continue')}
				</Button>
				{@render cancel()}
			</div>
		</form>
	{:else if step === 'scan'}
		<form onsubmit={enable} class="space-y-3">
			<p class="text-sm text-gray-600 dark:text-gray-300 m-0">{t('settings.security.scan')}</p>
			<div class="flex justify-center"><QrCode value={uri} label={t('settings.security.qrLabel')} /></div>
			<p class="text-xs text-gray-500 dark:text-gray-400 m-0">{t('settings.security.manual')}</p>
			<p class="font-mono text-sm break-all m-0 select-all" data-testid="mfa-secret">{groupedSecret}</p>
			<div>
				<Label for="mfa-setup-code" class="mb-1">{t('auth.mfa.code')}</Label>
				<Input
					id="mfa-setup-code"
					inputmode="numeric"
					autocomplete="one-time-code"
					maxlength={7}
					bind:value={code}
					disabled={busy}
					required
				/>
			</div>
			<div class="flex gap-2">
				<Button type="submit" disabled={busy || !code} data-testid="mfa-setup-enable">
					{replace ? t('settings.security.replaceConfirm') : t('settings.security.enable')}
				</Button>
				{@render cancel()}
			</div>
		</form>
	{:else}
		<Alert color="green">
			{replace ? t('settings.security.replaced') : t('settings.security.enabled')}
		</Alert>
		<RecoveryCodes codes={recoveryCodes} ondone={onfinished} />
	{/if}
</div>
