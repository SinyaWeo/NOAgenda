<script lang="ts">
	import { apiPost } from '#lib/api.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import { Alert, Button, Input, Label } from 'flowbite-svelte';

	/**
	 * Sends the link that confirms an email address again. With the `account` (who has just given the right password)
	 * a mistyped address can be corrected here too; without it, only an address that is known gets one.
	 */
	let {
		account,
		fixed = false,
		email = $bindable('')
	}: {
		account?: { username: string; password: string };
		/** The link goes to the address the account has: it cannot be corrected here. */
		fixed?: boolean;
		/** The address the account has now. */
		email?: string;
	} = $props();

	let busy = $state(false);
	let error = $state('');
	let done = $state('');

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		error = '';
		done = '';
		try {
			if (account) {
				const { sent } = await apiPost<{ sent: boolean }>('/auth/email/correct', { ...account, email });
				done = t(sent ? 'auth.resend.sent' : 'auth.resend.wait', { email });
			} else {
				await apiPost('/auth/email/resend', { email });
				done = t('auth.resend.ok');
			}
		} catch (e: unknown) {
			error = errMessage(e, t('auth.resend.failed'));
		} finally {
			busy = false;
		}
	}
</script>

<form onsubmit={submit} class="flex flex-col gap-2 mb-4" data-testid="confirm-link">
	<Label for="resend-email">{t(account && !fixed ? 'auth.resend.correct' : 'auth.resend.label')}</Label>
	<div class="flex gap-2">
		<Input
			id="resend-email"
			autocomplete="email"
			type="email"
			bind:value={email}
			placeholder={t('auth.emailPlaceholder')}
			required
			readonly={fixed}
			class="flex-1"
		/>
		<Button type="submit" color="light" class="shrink-0" disabled={busy}>{t('auth.resend.button')}</Button>
	</div>
	{#if error}<Alert color="red">{error}</Alert>{/if}
	<p class="text-xs text-gray-500 dark:text-gray-400 m-0" role="status">{done}</p>
</form>
