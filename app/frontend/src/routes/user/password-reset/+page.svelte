<script lang="ts">
	import { appName } from '#lib/appName.svelte.js';
	import Logo from '#lib/components/Logo.svelte';
	import { errMessage } from '#lib/errors.js';
	import { ApiError, apiPost } from '#lib/api.js';
	import { authSession, logout } from '#lib/auth.svelte.js';
	import { browserZone } from '#lib/zone-question.js';
	import { leaveSignInNote } from '#lib/sign-in-note.js';
	import { mailEnabled } from '#lib/appConfig.svelte.js';
	import { maySignOut } from '#lib/sign-out.js';
	import TermsCheckbox from '#lib/components/TermsCheckbox.svelte';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { Alert, Button, Card, Input, Label, Spinner } from 'flowbite-svelte';
	import { t } from '#lib/i18n/index.js';
	import { EyeOutline, EyeSlashOutline } from 'flowbite-svelte-icons';

	let password = $state('');
	let confirmPassword = $state('');
	let acceptTerms = $state(false);
	let error = $state('');
	let success = $state(false);
	let loading = $state(false);
	let showPassword = $state(false);
	/** Asked before anything is typed: is the link still good, and whose account is it for? */
	let link = $state<'checking' | 'good' | 'dead'>('checking');
	let username = $state('');
	/**
	 * Opened from the activation email of an account an admin created (same mechanism, other wording). The server
	 * knows best: such an account can also be activated through "Forgot password?".
	 */
	let invite = $state(page.url.searchParams.get('invite') === '1');
	const token = page.url.searchParams.get('token') ?? '';

	/** Somebody else is signed in here: they decide whether to leave, and do not end up in their own account. */
	const otherAccount = $derived(
		username && authSession.user && authSession.user.username !== username
			? (authSession.user.username ?? '')
			: ''
	);

	onMount(async () => {
		if (!token) {
			link = 'dead';
			error = t(invite ? 'auth.activate.incompleteLink' : 'auth.newPassword.incompleteLink');
			return;
		}
		try {
			const found = await apiPost<{ username: string; invite: boolean }>('/auth/password/check', { token });
			username = found.username;
			invite = found.invite;
			link = 'good';
		} catch (e: unknown) {
			if (e instanceof ApiError && e.status === 400) expired(e);
			else link = 'good'; // not known now (no connection, too many requests): sending the form will tell
		}
	});

	function expired(e: unknown) {
		link = 'dead';
		error = invite ? t('auth.activate.expired') : errMessage(e, t('auth.newPassword.failed'));
	}

	async function leaveOtherAccount() {
		if (await maySignOut()) await logout();
	}

	async function handleReset(event: SubmitEvent) {
		event.preventDefault();
		if (password !== confirmPassword) {
			error = t('auth.newPassword.mismatch');
			return;
		}
		loading = true;
		error = '';
		try {
			await apiPost('/auth/password/reset', {
				token,
				password,
				...(invite ? { timezone: browserZone(), acceptTerms } : {})
			});
			success = true;
			if (invite && username) leaveSignInNote({ username });
			setTimeout(() => goto('/user/login'), 2000);
		} catch (e: unknown) {
			const reason = errMessage(e, t(invite ? 'auth.activate.failed' : 'auth.newPassword.failed'));
			// The link may have been used or run out while the form was open.
			const stillGood = await apiPost('/auth/password/check', { token }).then(
				() => true,
				(why: unknown) => !(why instanceof ApiError && why.status === 400)
			);
			if (stillGood) error = reason;
			else expired(e);
		} finally {
			loading = false;
		}
	}
</script>

<main class="min-h-dvh flex items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
	<Card class="w-full max-w-md">
		<div class="text-center mb-6">
			<div class="flex justify-center mb-3"><Logo size={64} /></div>
			<h1 class="brand-text text-2xl font-bold">{appName.current}</h1>
			<p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
				{t(invite ? 'auth.activate.title' : 'auth.newPassword.title')}
			</p>
			{#if username}
				<p class="text-sm text-gray-700 dark:text-gray-300 mt-1 break-words" data-testid="link-account">
					{t('auth.link.for', { username })}
				</p>
			{/if}
		</div>

		{#if error}
			<Alert color="red" class="mb-4">{error}</Alert>
		{/if}

		{#if success}
			<Alert color="green">
				<p class="font-semibold">{t(invite ? 'auth.activate.success' : 'auth.newPassword.success')}</p>
				<p class="text-sm mt-1">{t('auth.newPassword.redirecting')}</p>
			</Alert>
		{:else if link === 'checking'}
			<div class="flex justify-center py-6"><Spinner /></div>
		{:else if link === 'dead'}
			{#if mailEnabled.current !== false}
				{#if invite}
					<p class="text-sm text-gray-600 dark:text-gray-300 mt-0 mb-3">{t('auth.activate.newLink')}</p>
				{/if}
				<Button href="/user/get-password-reset" class="w-full">{t('auth.link.requestNew')}</Button>
			{/if}
			<p class="text-sm text-center mt-4">
				<a href="/user/login" class="text-primary-700 dark:text-primary-400 underline hover:no-underline">
					{t('auth.goToSignIn')}
				</a>
			</p>
		{:else if otherAccount}
			<Alert color="yellow" class="mb-4" data-testid="other-account">
				{t('auth.link.otherAccount', { current: otherAccount, username })}
			</Alert>
			<div class="flex flex-col gap-2">
				<Button onclick={leaveOtherAccount}>{t('auth.link.signOut')}</Button>
				<Button color="light" href="/dashboard">{t('auth.link.stay')}</Button>
			</div>
		{:else}
			<form onsubmit={handleReset} class="flex flex-col gap-4">
				<div>
					<Label for="new-password" class="mb-1">{t('auth.newPassword.label')}</Label>
					<div class="flex gap-2">
						<Input
							id="new-password"
							autocomplete="new-password"
							type={showPassword ? 'text' : 'password'}
							bind:value={password}
							required
							minlength={8}
							class="flex-1"
						/>
						<Button
							type="button"
							color="light"
							aria-label={t('auth.showPassword')}
							aria-pressed={showPassword}
							onclick={() => (showPassword = !showPassword)}
							class="shrink-0 px-3"
						>
							{#if showPassword}<EyeSlashOutline class="w-4 h-4" />{:else}<EyeOutline class="w-4 h-4" />{/if}
						</Button>
					</div>
				</div>
				<div>
					<Label for="confirm-password" class="mb-1">{t('auth.newPassword.confirm')}</Label>
					<Input
						id="confirm-password"
						type="password"
						autocomplete="new-password"
						bind:value={confirmPassword}
						required
						minlength={8}
					/>
				</div>
				{#if invite}<TermsCheckbox id="activate-terms" bind:checked={acceptTerms} />{/if}
				<Button type="submit" disabled={loading || (invite && !acceptTerms)} class="w-full">
					{#if invite}
						{loading ? t('auth.activate.submitting') : t('auth.activate.submit')}
					{:else}
						{loading ? t('auth.newPassword.submitting') : t('auth.newPassword.submit')}
					{/if}
				</Button>
			</form>
		{/if}
	</Card>
</main>
