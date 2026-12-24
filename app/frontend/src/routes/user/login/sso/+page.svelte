<script module lang="ts">
	/**
	 * Answers (query strings) this tab is already handing to the server. Signing in makes the root layout
	 * render this page inside the app frame, which creates a new instance of it; that instance must wait for
	 * the first one to finish instead of finding the flow used up and reporting it as expired.
	 */
	const handling = new Set<string>();
</script>

<script lang="ts">
	import { appName } from '#lib/appName.svelte.js';
	import Logo from '#lib/components/Logo.svelte';
	import LoginCodeForm from '#lib/components/mfa/LoginCodeForm.svelte';
	import { errMessage } from '#lib/errors.js';
	import { apiError, apiFetch, apiPostAuth } from '#lib/api.js';
	import { startSession } from '#lib/auth.svelte.js';
	import { safeRedirect } from '#lib/redirect.js';
	import { providerAnswer, takePendingSso, type PendingSso } from '#lib/sso.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { LinkedIdentity } from '#lib/types-misc.js';
	import { t } from '#lib/i18n/index.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { Alert, Card, Spinner } from 'flowbite-svelte';
	import { onMount } from 'svelte';

	/**
	 * Where the identity provider sends the browser back to (register this address at the provider). Hands its
	 * answer and the flow this tab started to the server: to sign in, or to link the account in settings.
	 */
	let phase = $state<'working' | 'code' | 'failed'>('working');
	let error = $state('');
	/** The answer matched no account here: explain how to link one. */
	let notLinked = $state(false);
	let mfaToken = $state('');
	let pending = $state<PendingSso | null>(null);

	onMount(() => {
		const key = page.url.search;
		if (key && handling.has(key)) return; // another instance of this page is finishing it
		if (key) handling.add(key);
		const answer = providerAnswer(key);
		pending = takePendingSso();
		void finish(answer);
	});

	/**
	 * Show why it did not work. The one-time code leaves the address bar and the history: success replaces
	 * this history entry with the page it leads to, and a failure with the bare address (same page, so the
	 * message stays).
	 */
	function fail(message: string) {
		error = message;
		phase = 'failed';
		if (page.url.search) void goto(page.url.pathname, { replace: true });
	}

	async function finish(answer: ReturnType<typeof providerAnswer>) {
		if (!pending) return fail(t('auth.sso.expired'));
		if (!answer) return fail(t('auth.sso.noAnswer'));
		if (answer.error)
			return fail(answer.error === 'access_denied' ? t('auth.sso.cancelled') : t('auth.sso.providerError'));
		try {
			if (pending.purpose === 'link') await link(pending, answer.query);
			else await signIn(pending, answer.query);
		} catch (e) {
			fail(e instanceof Error ? errMessage(e) : t('auth.unknownError'));
		}
	}

	async function signIn(p: PendingSso, query: string) {
		const res = await apiFetch('/auth/oidc/callback', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ flow: p.flow, query })
		});
		if (!res.ok) {
			const body: { code?: string } = await res
				.clone()
				.json()
				.catch(() => ({}));
			notLinked = body.code === 'SSO_NOT_LINKED';
			throw await apiError(res, t('auth.sso.failed'));
		}
		const data: { access_token?: string; mfaRequired?: boolean; mfaToken?: string } = await res.json();
		if (data.mfaRequired && data.mfaToken) {
			mfaToken = data.mfaToken;
			phase = 'code';
			return;
		}
		await openSession(data.access_token ?? '');
	}

	async function openSession(accessToken: string) {
		if (!(await startSession(accessToken))) throw new Error(t('auth.loadAccountFailed'));
		await goto(safeRedirect(pending?.returnTo), { replace: true });
	}

	async function link(p: PendingSso, query: string) {
		const identity = await apiPostAuth<LinkedIdentity>('/user/identities/link/callback', {
			flow: p.flow,
			query
		});
		showToast(t('settings.identities.linked', { provider: identity.providerName }));
		await goto(safeRedirect(p.returnTo || '/user/settings/security'), { replace: true });
	}

	function restart(reason?: string) {
		if (reason) fail(reason);
		else void goto('/user/login', { replace: true });
	}
</script>

<main class="min-h-[60vh] flex items-center justify-center p-4">
	<Card class="w-full max-w-md" data-testid="sso-callback">
		<div class="text-center mb-6">
			<div class="flex justify-center mb-3"><Logo size={48} /></div>
			<h1 class="brand-text text-xl font-bold">{appName.current}</h1>
		</div>

		{#if phase === 'working'}
			<p
				class="flex items-center justify-center gap-2 text-sm text-gray-600 dark:text-gray-300"
				role="status"
			>
				<Spinner size="4" />
				{pending?.purpose === 'link' ? t('auth.sso.linking') : t('auth.sso.signingIn')}
			</p>
		{:else if phase === 'code'}
			<LoginCodeForm {mfaToken} onsuccess={openSession} onrestart={restart} />
		{:else}
			<Alert color="red" class="mb-4">{error}</Alert>
			{#if notLinked}
				<p class="text-sm text-gray-600 dark:text-gray-300">{t('auth.sso.notLinkedHelp')}</p>
			{/if}
			<p class="text-sm text-center mt-4">
				{#if pending?.purpose === 'link'}
					<a
						href="/user/settings/security"
						class="text-primary-700 dark:text-primary-400 underline hover:no-underline"
					>
						{t('auth.sso.backToSettings')}
					</a>
				{:else}
					<a href="/user/login" class="text-primary-700 dark:text-primary-400 underline hover:no-underline">
						{t('auth.sso.backToLogin')}
					</a>
				{/if}
			</p>
		{/if}
	</Card>
</main>
