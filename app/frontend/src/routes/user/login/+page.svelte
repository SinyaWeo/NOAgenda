<script lang="ts">
	import { appName } from '#lib/appName.svelte.js';
	import Logo from '#lib/components/Logo.svelte';
	import { errMessage } from '#lib/errors.js';
	import { onMount } from 'svelte';
	import { apiError, apiFetch } from '#lib/api.js';
	import { authSession, startSession } from '#lib/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { Alert, Button, Card, Input, Label } from 'flowbite-svelte';
	import { t } from '#lib/i18n/index.js';
	import LanguageSwitcher from '#lib/components/LanguageSwitcher.svelte';
	import LoginCodeForm from '#lib/components/mfa/LoginCodeForm.svelte';
	import { demoMode, ssoProviders } from '#lib/appConfig.svelte.js';
	import { ISSUES_URL } from '#lib/project-links.js';
	import { safeRedirect } from '#lib/redirect.js';
	import { waitingOnDevice } from '#lib/outbox.svelte.js';
	import { startSso } from '#lib/sso.js';
	import { takeSignInNote } from '#lib/sign-in-note.js';
	import ConfirmLinkForm from '#lib/components/ConfirmLinkForm.svelte';
	import { EyeOutline, EyeSlashOutline } from 'flowbite-svelte-icons';

	/** Whoever has just got an account comes here to sign in to it. */
	const note = takeSignInNote();
	let username = $state(note?.username ?? '');
	let password = $state('');
	let error = $state('');
	let loading = $state(false);
	let showPassword = $state(false);
	/** The right password of an account whose address is not confirmed: the link can be sent again, or elsewhere. */
	let unconfirmed = $state<{ username: string; password: string } | null>(null);
	let unconfirmedEmail = $state('');
	/** Whether they may correct it here: only while nobody has used the account yet. */
	let correctable = $state(false);
	/** Set after the right password when the account has 2FA on: the code step is shown. */
	let mfaToken = $state<string | null>(null);
	/** The single sign-on provider being opened (its button shows progress). */
	let ssoBusy = $state<string | null>(null);

	/** Changes made offline that a session which ended left on this device. */
	const waiting = waitingOnDevice();
	const back = page.url.searchParams.get('redirect');
	const registerPath = back ? `/user/register?redirect=${encodeURIComponent(back)}` : '/user/register';
	const expired = page.url.searchParams.get('reason') === 'expired';

	// Someone who is already signed in has no business on this page.
	$effect(() => {
		if (authSession.status === 'authenticated' && !loading) {
			goto(safeRedirect(page.url.searchParams.get('redirect')), { replace: true });
		}
	});

	let registrationEnabled = $state(true);
	let demoUsers = $state<
		{ username: string; name: string; password: string; role: string; teamRole?: string | null }[]
	>([]);
	onMount(async () => {
		const cfg: {
			registrationEnabled?: boolean;
			demoUsers?: {
				username: string;
				name: string;
				password: string;
				role: string;
				teamRole?: string | null;
			}[];
		} = await apiFetch('/auth/config')
			.then((r) => (r.ok ? r.json() : {}))
			.catch(() => ({}));
		registrationEnabled = cfg.registrationEnabled !== false;
		demoUsers = cfg.demoUsers ?? [];
	});

	async function handleLogin(event: Event) {
		event.preventDefault();
		loading = true;
		error = '';
		unconfirmed = null;
		try {
			const response = await apiFetch('/auth/login', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ username, password })
			});
			if (!response.ok) {
				const data = await response
					.clone()
					.json()
					.catch(() => ({}));
				if (data.code === 'EMAIL_NOT_VERIFIED') {
					unconfirmed = { username, password };
					unconfirmedEmail = data.email ?? '';
					correctable = data.correctable === true;
				}
				// Same wording as everywhere else: friendly 429, validation arrays joined, no raw 5xx text.
				throw await apiError(response, t('auth.loginFailed'));
			}
			const data: { access_token?: string; mfaRequired?: boolean; mfaToken?: string } = await response.json();
			if (data.mfaRequired && data.mfaToken) {
				mfaToken = data.mfaToken;
				password = '';
				return;
			}
			await finishLogin(data.access_token ?? '');
		} catch (e) {
			error = e instanceof Error ? errMessage(e) : t('auth.unknownError');
		} finally {
			loading = false;
		}
	}

	async function finishLogin(accessToken: string) {
		if (!(await startSession(accessToken))) throw new Error(t('auth.loadAccountFailed'));
		goto(safeRedirect(page.url.searchParams.get('redirect')), { replace: true });
	}

	/** Back from the 2FA code step to the password, with the reason when it was not asked for. */
	function backToPassword(reason?: string) {
		mfaToken = null;
		error = reason ?? '';
	}

	/** Single sign-on: off to the identity provider; it sends the browser back to /user/login/sso. */
	async function signInWith(slug: string) {
		ssoBusy = slug;
		error = '';
		try {
			await startSso(slug, 'login', safeRedirect(page.url.searchParams.get('redirect')));
		} catch (e) {
			error = e instanceof Error ? errMessage(e) : t('auth.unknownError');
			ssoBusy = null;
		}
	}
</script>

<main class="min-h-dvh flex items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
	<Card class="w-full max-w-md">
		<div class="text-center mb-6">
			<div class="flex justify-center mb-3"><Logo size={64} /></div>
			<h1 class="brand-text text-2xl font-bold">{appName.current}</h1>
			<p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
				{t('auth.signInTitle')}
			</p>
		</div>

		{#if demoMode.current}
			<Alert color="yellow" class="mb-4" data-testid="demo-wip">
				<p class="font-medium m-0">{t('auth.demo.wipTitle')}</p>
				<p class="text-sm mt-1 mb-0">
					{t('auth.demo.wipText')}
					<a href={ISSUES_URL} target="_blank" rel="noopener noreferrer" class="underline">
						{t('auth.demo.wipReport')}
					</a>
				</p>
			</Alert>
		{/if}
		{#if expired && !error}
			<Alert color="yellow" class="mb-4">{t('auth.sessionExpired')}</Alert>
		{/if}
		{#if note && !error}
			<Alert color="green" class="mb-4" data-testid="account-ready">{t('auth.login.ready')}</Alert>
		{/if}
		{#if waiting}
			<Alert color="yellow" class="mb-4" data-testid="waiting-changes">
				{t('offline.waitingSignIn', { count: waiting })}
			</Alert>
		{/if}
		{#if error}
			<Alert color="red" class="mb-4">{error}</Alert>
		{/if}

		{#if unconfirmed}
			<ConfirmLinkForm account={unconfirmed} fixed={!correctable} bind:email={unconfirmedEmail} />
		{/if}

		{#if mfaToken}
			<LoginCodeForm {mfaToken} onsuccess={finishLogin} onrestart={backToPassword} />
		{:else}
			{#if demoUsers.length}
				<div class="mb-4 rounded-lg border border-gray-200 dark:border-gray-700 p-3">
					<p class="text-sm font-medium">{t('auth.demo.title')}</p>
					<p class="text-xs text-gray-500 dark:text-gray-400 mb-2">{t('auth.demo.hint')}</p>
					<table class="w-full text-xs">
						<tbody>
							{#each demoUsers as u (u.username)}
								<tr
									class="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700"
									onclick={() => {
										username = u.username;
										password = u.password;
									}}
								>
									<td class="py-1 pr-2 font-mono">{u.username}</td>
									<td class="py-1 pr-2 font-mono">{u.password}</td>
									<td class="py-1 text-right text-gray-500 dark:text-gray-400">
										{u.role === 'admin'
											? t('auth.demo.role.admin')
											: u.teamRole === 'manager'
												? t('auth.demo.role.manager')
												: u.teamRole === 'member'
													? t('auth.demo.role.member')
													: t('auth.demo.role.user')}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}

			<form onsubmit={handleLogin} class="flex flex-col gap-4">
				<div>
					<Label for="login-username" class="mb-1">{t('auth.login.name')}</Label>
					<Input id="login-username" type="text" autocomplete="username" bind:value={username} required />
				</div>
				<div>
					<Label for="login-password" class="mb-1">{t('common.field.password')}</Label>
					<div class="flex gap-2">
						<Input
							id="login-password"
							autocomplete="current-password"
							type={showPassword ? 'text' : 'password'}
							bind:value={password}
							required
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
				<Button type="submit" disabled={loading} class="w-full mt-1">
					{loading ? t('auth.signingIn') : t('auth.signIn')}
				</Button>
			</form>

			{#if ssoProviders.current.length}
				<div class="flex items-center gap-3 my-4" aria-hidden="true">
					<span class="h-px flex-1 bg-gray-200 dark:bg-gray-700"></span>
					<span class="text-xs text-gray-500 dark:text-gray-400">{t('auth.sso.or')}</span>
					<span class="h-px flex-1 bg-gray-200 dark:bg-gray-700"></span>
				</div>
				<div class="flex flex-col gap-2" data-testid="sso-buttons">
					{#each ssoProviders.current as provider (provider.slug)}
						<Button
							color="light"
							class="w-full"
							disabled={ssoBusy !== null}
							onclick={() => signInWith(provider.slug)}
						>
							{ssoBusy === provider.slug
								? t('auth.sso.redirecting')
								: t('auth.sso.signInWith', { provider: provider.name })}
						</Button>
					{/each}
				</div>
			{/if}
		{/if}

		{#if registrationEnabled}
			<p class="text-sm text-center text-gray-500 dark:text-gray-400 mt-4">
				{t('auth.noAccount')}
				<a href={registerPath} class="text-primary-700 dark:text-primary-400 underline hover:no-underline">
					{t('auth.register')}
				</a>
			</p>
		{/if}
		<p class="text-sm text-center mt-1">
			<a href="/user/get-password-reset" class="text-gray-500 dark:text-gray-400 hover:underline text-xs">
				{t('auth.forgotPassword')}
			</a>
		</p>
		<p class="text-xs text-center text-gray-500 dark:text-gray-400 mt-4">
			<a href="/terms" class="hover:underline">{t('auth.terms')}</a> ·
			<a href="/privacy" class="hover:underline">{t('auth.privacy')}</a>
		</p>
		<LanguageSwitcher />
	</Card>
</main>
