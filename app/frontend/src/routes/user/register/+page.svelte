<script lang="ts">
	import { appName } from '#lib/appName.svelte.js';
	import Logo from '#lib/components/Logo.svelte';
	import { errMessage } from '#lib/errors.js';
	import { apiFetch, apiPost } from '#lib/api.js';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { Alert, Button, Card, Helper, Input, Label } from 'flowbite-svelte';
	import { t, locale } from '#lib/i18n/index.js';
	import { page } from '$app/state';
	import { authSession } from '#lib/auth.svelte.js';
	import { safeRedirect } from '#lib/redirect.js';
	import { leaveSignInNote } from '#lib/sign-in-note.js';
	import ConfirmLinkForm from '#lib/components/ConfirmLinkForm.svelte';
	import TermsCheckbox from '#lib/components/TermsCheckbox.svelte';
	import LanguageSwitcher from '#lib/components/LanguageSwitcher.svelte';
	import { EyeOutline, EyeSlashOutline } from 'flowbite-svelte-icons';

	let username = $state('');
	let email = $state('');
	let password = $state('');
	let error = $state('');
	let loading = $state(false);
	let showPassword = $state(false);
	let checkEmail = $state(false);
	let sentTo = $state('');
	let acceptTerms = $state(false);
	let emailVerificationRequired = $state(false); // from the same /auth/config call as the other flags
	let registrationEnabled = $state(true);
	let inviteRequired = $state(false);
	let inviteCode = $state('');
	let confirmDays = $state<number | null>(null);

	/** The page somebody was going to before they needed an account. */
	const back = page.url.searchParams.get('redirect');
	const loginPath = back ? `/user/login?redirect=${encodeURIComponent(back)}` : '/user/login';

	// Someone who is already signed in has an account.
	$effect(() => {
		if (authSession.status === 'authenticated') goto(safeRedirect(back), { replace: true });
	});

	// The operator may close registration or require an invite code for a soft launch.
	onMount(async () => {
		const cfg: {
			registrationEnabled?: boolean;
			inviteRequired?: boolean;
			emailVerificationRequired?: boolean;
			confirmDays?: number;
		} = await apiFetch('/auth/config')
			.then((r) => (r.ok ? r.json() : {}))
			.catch(() => ({}));
		registrationEnabled = cfg.registrationEnabled !== false;
		inviteRequired = cfg.inviteRequired === true;
		emailVerificationRequired = cfg.emailVerificationRequired === true;
		confirmDays = cfg.confirmDays ?? null;
	});

	async function handleRegister(event: SubmitEvent) {
		event.preventDefault();
		loading = true;
		error = '';
		try {
			await apiPost('/users', {
				username,
				email,
				password,
				acceptTerms,
				language: locale.current,
				timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
				...(inviteRequired ? { inviteCode: inviteCode.trim() } : {})
			});
			if (emailVerificationRequired) {
				sentTo = email;
				checkEmail = true;
			} else {
				leaveSignInNote({ username: username.trim() });
				goto(loginPath);
			}
		} catch (e: unknown) {
			error = errMessage(e, t('auth.register.failed'));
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
			<p class="text-sm text-gray-500 dark:text-gray-400 mt-1">{t('auth.register.title')}</p>
		</div>

		{#if error}
			<Alert color="red" class="mb-4">{error}</Alert>
		{/if}

		{#if !registrationEnabled}
			<Alert color="yellow" class="mb-4">
				<p class="font-semibold">{t('auth.register.closedTitle')}</p>
				<p class="text-sm mt-1">{t('auth.register.closedBody')}</p>
			</Alert>
			<p class="text-sm text-center mt-4">
				<a href={loginPath} class="text-primary-700 dark:text-primary-400 underline hover:no-underline">
					{t('auth.goToSignIn')}
				</a>
			</p>
		{:else if checkEmail}
			<Alert color="green" class="mb-4">
				<p class="font-semibold">{t('auth.checkEmail')}</p>
				<p class="text-sm mt-1">
					{t('auth.register.sentLink', { email: sentTo })}
				</p>
				{#if confirmDays}
					<p class="text-sm mt-1">{t('auth.register.confirmDays', { count: confirmDays })}</p>
				{/if}
			</Alert>
			<ConfirmLinkForm account={{ username, password }} bind:email />
			<p class="text-sm text-center mt-4">
				<a href={loginPath} class="text-primary-700 dark:text-primary-400 underline hover:no-underline">
					{t('auth.goToSignIn')}
				</a>
			</p>
		{:else}
			<form onsubmit={handleRegister} class="flex flex-col gap-4">
				{#if inviteRequired}
					<div>
						<Label for="reg-invite" class="mb-1">{t('auth.register.inviteCode')}</Label>
						<Input id="reg-invite" type="text" bind:value={inviteCode} required autocomplete="off" />
						<Helper class="mt-1">{t('auth.register.inviteHelp')}</Helper>
					</div>
				{/if}
				<div>
					<Label for="reg-username" class="mb-1">{t('common.field.username')}</Label>
					<Input id="reg-username" type="text" autocomplete="username" bind:value={username} required />
					<Helper class="mt-1">{t('auth.register.usernameHint')}</Helper>
				</div>
				<div>
					<Label for="reg-email" class="mb-1">{t('common.field.email')}</Label>
					<Input id="reg-email" type="email" autocomplete="email" bind:value={email} required />
				</div>
				<div>
					<Label for="reg-password" class="mb-1">{t('common.field.password')}</Label>
					<div class="flex gap-2">
						<Input
							id="reg-password"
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
					<Helper class="mt-1">{t('auth.register.passwordHint')}</Helper>
				</div>
				<TermsCheckbox id="reg-terms" bind:checked={acceptTerms} />
				<Button type="submit" disabled={loading || !acceptTerms} class="w-full mt-1">
					{loading ? t('auth.register.submitting') : t('auth.register.submit')}
				</Button>
			</form>

			<p class="text-sm text-center text-gray-500 dark:text-gray-400 mt-4">
				{t('auth.register.haveAccount')}
				<a href={loginPath} class="text-primary-700 dark:text-primary-400 underline hover:no-underline">
					{t('auth.signIn')}
				</a>
			</p>
		{/if}
		<LanguageSwitcher />
	</Card>
</main>
