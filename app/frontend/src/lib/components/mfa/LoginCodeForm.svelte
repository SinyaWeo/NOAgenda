<script lang="ts">
	import { apiError, apiFetch } from '#lib/api.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import { Alert, Button, Input, Label } from 'flowbite-svelte';

	/**
	 * Second step of signing in to an account with 2FA on (after the password or a single sign-on): the code
	 * from the authenticator app, or a recovery code.
	 */
	let {
		mfaToken,
		onsuccess,
		onrestart
	}: {
		/** From the first step (`mfaRequired` answer). */
		mfaToken: string;
		/** The code was right: open the session with this access token. */
		onsuccess: (accessToken: string) => Promise<void>;
		/** Back to the first step: asked for, or (with the reason) because it is too old or the account got locked. */
		onrestart: (reason?: string) => void;
	} = $props();

	let code = $state('');
	let useRecovery = $state(false);
	let loading = $state(false);
	let error = $state('');

	async function submit(event: Event) {
		event.preventDefault();
		if (!code) return;
		loading = true;
		error = '';
		try {
			const response = await apiFetch('/auth/login/code', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ mfaToken, code })
			});
			if (!response.ok) {
				const raw = await response.clone().text();
				const failure = await apiError(response, t('auth.loginFailed'));
				code = '';
				if (response.status === 401 && !/Invalid code/.test(raw)) {
					onrestart(errMessage(failure));
					return;
				}
				throw failure;
			}
			const data: { access_token: string } = await response.json();
			await onsuccess(data.access_token);
		} catch (e) {
			error = e instanceof Error ? errMessage(e) : t('auth.unknownError');
		} finally {
			loading = false;
		}
	}
</script>

{#if error}
	<Alert color="red" class="mb-4">{error}</Alert>
{/if}
<form onsubmit={submit} class="flex flex-col gap-4" data-testid="mfa-login">
	<div>
		<h2 class="text-base font-semibold text-gray-900 dark:text-white m-0">{t('auth.mfa.title')}</h2>
		<p class="text-sm text-gray-600 dark:text-gray-300 mt-1 mb-0">
			{useRecovery ? t('auth.mfa.recoveryPrompt') : t('auth.mfa.prompt')}
		</p>
	</div>
	<div>
		<Label for="login-code" class="mb-1">
			{useRecovery ? t('auth.mfa.recoveryCode') : t('auth.mfa.code')}
		</Label>
		<Input
			id="login-code"
			type="text"
			inputmode={useRecovery ? 'text' : 'numeric'}
			autocomplete="one-time-code"
			maxlength={useRecovery ? 32 : 7}
			bind:value={code}
			data-autofocus
			required
		/>
	</div>
	<Button type="submit" disabled={loading || !code} class="w-full">
		{loading ? t('auth.mfa.verifying') : t('auth.mfa.verify')}
	</Button>
	<div class="flex justify-between text-xs">
		<button
			type="button"
			class="bg-transparent border-0 p-0 cursor-pointer text-primary-600 dark:text-primary-400 hover:underline"
			onclick={() => {
				useRecovery = !useRecovery;
				code = '';
			}}
		>
			{useRecovery ? t('auth.mfa.useApp') : t('auth.mfa.useRecovery')}
		</button>
		<button
			type="button"
			class="bg-transparent border-0 p-0 cursor-pointer text-gray-500 dark:text-gray-400 hover:underline"
			onclick={() => onrestart()}
		>
			{t('auth.mfa.back')}
		</button>
	</div>
</form>
