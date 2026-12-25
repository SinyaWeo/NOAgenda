<script lang="ts">
	import { showsDark } from '#lib/theme.svelte.js';
	import { keepFocus, type FocusKeeper } from '#lib/focus.js';
	import { pageTitle } from '#lib/page-title.svelte.js';
	import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
	import TextConflictDialog from '#lib/components/TextConflictDialog.svelte';
	import { cancelConflict } from '#lib/textConflict.svelte.js';
	import StepUpDialog from '#lib/components/StepUpDialog.svelte';
	import MfaEnrollGate from '#lib/components/mfa/MfaEnrollGate.svelte';
	import { mfaGate } from '#lib/mfa.svelte.js';
	import { appName, loadAppName } from '#lib/appName.svelte.js';
	import { registerServiceWorker } from '#lib/pwa.svelte.js';
	import { isMultiUserPage, loadAppConfig, singleUserMode } from '#lib/appConfig.svelte.js';
	import '../assets/app.css';
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';
	import {
		authSession,
		followOtherWindow,
		initializeAuth,
		logout as signOut,
		revalidateSession
	} from '#lib/auth.svelte.js';
	import { finishSignOut } from '#lib/api.js';
	import { network, watchNetwork } from '#lib/network.svelte.js';
	import { flushOutbox, outbox, syncOutbox, syncRefused } from '#lib/outbox.svelte.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { cancelConfirm } from '#lib/confirm.svelte.js';
	import { maySignOut } from '#lib/sign-out.js';
	import ZoneQuestion from '#lib/components/layout/ZoneQuestion.svelte';
	import OfflineBanner from '#lib/components/layout/OfflineBanner.svelte';
	import { isAdmin } from '#lib/roles.js';
	import ToastContainer from '#lib/components/Toast.svelte';
	import Sidebar from '#lib/components/layout/Sidebar.svelte';
	import SearchBox from '#lib/components/layout/SearchBox.svelte';
	import QuickAdd from '#lib/components/layout/QuickAdd.svelte';
	import NotificationsMenu from '#lib/components/layout/NotificationsMenu.svelte';
	import UserMenu from '#lib/components/layout/UserMenu.svelte';
	import { page } from '$app/state';
	import { afterNavigate, goto, onNavigate } from '$app/navigation';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { ThemeProvider } from 'flowbite-svelte';
	import { BarsOutline } from 'flowbite-svelte-icons';

	let { children }: { children?: Snippet } = $props();

	const user = $derived(authSession.user);
	const currentPath = $derived(page.url.pathname);

	// Pages anyone may open without being signed in. Everything else needs a session.
	const PUBLIC_ROUTES = [
		'/',
		'/user/login',
		'/user/login/sso',
		'/user/register',
		'/user/get-password-reset',
		'/user/password-reset',
		'/user/verify-email',
		'/terms',
		'/privacy'
	];
	// A public share link (`/shared#<token>`) is shown on its own, without the app around it, signed in or not.
	const isSharedView = $derived(currentPath.replace(/\/+$/, '') === '/shared');
	const isPublicRoute = $derived(
		isSharedView || PUBLIC_ROUTES.includes(currentPath.replace(/\/+$/, '') || '/')
	);
	// These are about an account that is perhaps not the one signed in here, so they too stand on their own. The page
	// single sign-on returns to must not be rebuilt either: its answer is good once.
	const ACCOUNT_LINKS = [
		'/user/login/sso',
		'/user/register',
		'/user/get-password-reset',
		'/user/password-reset',
		'/user/verify-email'
	];
	const standsAlone = $derived(isSharedView || ACCOUNT_LINKS.includes(currentPath.replace(/\/+$/, '')));

	// Browser-tab titles while a page has not given its own (`PageTitle.svelte`, also part of `PageHeader`).
	const TITLES: [string, MessageKey][] = [
		['/dashboard', 'layout.title.dashboard'],
		['/inbox', 'layout.nav.inbox'],
		['/projects/new', 'layout.title.newProject'],
		['/projects', 'layout.title.projects'],
		['/tasks/create', 'layout.title.newTask'],
		['/tasks', 'layout.title.tasks'],
		['/ideas', 'layout.title.ideas'],
		['/upcoming', 'layout.title.upcoming'],
		['/teams', 'layout.title.teams'],
		['/activity', 'layout.title.activity'],
		['/approvals', 'layout.nav.approvals'],
		['/archive', 'layout.nav.archive'],
		['/trash', 'layout.nav.trash'],
		['/labels', 'layout.title.labels'],
		['/templates', 'layout.title.templates'],
		['/filters', 'layout.title.filters'],
		['/mindmap', 'layout.title.mindmap'],
		['/about', 'layout.title.about'],
		['/admin', 'layout.title.admin'],
		['/user/settings', 'layout.title.settings'],
		['/user/login', 'layout.title.login'],
		['/user/register', 'layout.title.register'],
		['/user/get-password-reset', 'layout.title.resetRequest'],
		['/user/password-reset', 'layout.title.resetPassword'],
		['/user/verify-email', 'layout.title.verifyEmail'],
		['/terms', 'layout.title.terms'],
		['/privacy', 'layout.title.privacy']
	];
	const title = $derived.by(() => {
		if (pageTitle.current) return pageTitle.current;
		const key = TITLES.find(
			([prefix]) => currentPath === prefix || currentPath.startsWith(prefix + '/')
		)?.[1];
		return key ? t(key) : undefined;
	});

	// SvelteKit reads the title out right after a navigation. A name that arrives later (a project's, once it
	// is loaded) is announced from here.
	let titleAtArrival = $state('');
	const lateTitle = $derived(pageTitle.current !== titleAtArrival ? pageTitle.current : '');
	afterNavigate(() => {
		titleAtArrival = title ?? '';
	});

	let focusKeeper: FocusKeeper | undefined;
	onNavigate(({ from, to }) => {
		if (from?.url.pathname !== to?.url.pathname) focusKeeper?.forget();
	});

	// Mobile: the sidebar becomes a slide-in drawer.
	let isMobile = $state(false);
	let mobileNavOpen = $state(false);
	let signingOut = $state(false);

	onMount(() => {
		focusKeeper = keepFocus();
		void loadAppName();
		void loadAppConfig();
		void registerServiceWorker();
		const mq = window.matchMedia('(max-width: 767px)');
		const sync = () => {
			isMobile = mq.matches;
			if (!mq.matches) mobileNavOpen = false;
		};
		sync();
		mq.addEventListener('change', sync);

		// Sign-in state is shared between tabs through localStorage: follow a logout (or login)
		// done in another tab instead of staying "signed in" until the next failing request.
		const onStorage = (e: StorageEvent) => {
			// Changes queued or sent offline in another window: show the same count here.
			if (e.key?.startsWith('noa.outbox.')) syncOutbox();
			if (e.key?.startsWith('noa.outboxRefused.')) syncRefused();
			if (e.key === 'access_token') followOtherWindow();
		};
		window.addEventListener('storage', onStorage);
		// A page the browser had put to sleep (Back button) missed those events.
		const onPageShow = (e: PageTransitionEvent) => {
			if (e.persisted) followOtherWindow();
		};
		window.addEventListener('pageshow', onPageShow);

		// Back online: finish a sign-out made offline, or check the session opened offline, then send the changes made meanwhile.
		const stopWatching = watchNetwork(async (outdated) => {
			await finishSignOut();
			await revalidateSession();
			if (authSession.status !== 'authenticated') return;
			const sent = await flushOutbox();
			// Not reloaded by itself: the user may be typing. (After sending, that toast offers it already.)
			if (outdated && !sent)
				showToast(t('offline.backOnline'), 'info', 10_000, {
					label: t('offline.reload'),
					run: () => window.location.reload()
				});
		});

		void (async () => {
			await initializeAuth();
			if (authSession.status === 'authenticated' && network.online && outbox.entries.length)
				await flushOutbox();
		})();
		return () => {
			focusKeeper?.stop();
			mq.removeEventListener('change', sync);
			window.removeEventListener('storage', onStorage);
			window.removeEventListener('pageshow', onPageShow);
			stopWatching();
		};
	});

	// A question asked on the page just left ("Delete this project?") must not be answered on the next one.
	afterNavigate(cancelConfirm);
	afterNavigate(cancelConflict);

	// Close the drawer after navigating.
	$effect(() => {
		void currentPath;
		mobileNavOpen = false;
	});

	// Central route guard: no session on a protected page -> sign in, then come back here.
	$effect(() => {
		if (authSession.status !== 'unauthenticated' || isPublicRoute || signingOut) return;
		const back = page.url.pathname + page.url.search;
		goto(`/user/login?redirect=${encodeURIComponent(back)}`, { replace: true });
	});

	// Single-user mode: no teams and no sharing pages.
	$effect(() => {
		if (singleUserMode.current && isMultiUserPage(currentPath)) goto('/dashboard', { replace: true });
	});

	// Apply the signed-in user's theme.
	$effect(() => {
		const session = authSession;
		if (session.status !== 'authenticated' || !session.user) return;
		const theme = session.user.theme ?? 'light';
		document.documentElement.classList.toggle('dark', showsDark(theme));
		try {
			localStorage.setItem('theme', theme);
		} catch (_) {} // read by app.html before first paint
	});

	async function logout() {
		if (!(await maySignOut())) return;
		signingOut = true; // an explicit logout should not be remembered as a "come back here" redirect
		try {
			await signOut();
			await goto('/user/login');
		} finally {
			signingOut = false;
		}
	}
</script>

<svelte:head>
	<title>{title ? t('layout.titleWithApp', { title, app: appName.current }) : appName.current}</title>
</svelte:head>

<p class="sr-only" role="status">{lateTitle}</p>

<ThemeProvider theme={{ card: { base: 'p-5' } }}>
	{#if standsAlone}
		{@render children?.()}
	{:else if user !== null && (mfaGate.current || mfaGate.holding)}
		<!-- 2FA is required for this account and not set up yet: nothing else works until it is. -->
		<MfaEnrollGate onlogout={logout} />
	{:else if user !== null}
		<a
			href="#main-content"
			class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-500 focus:bg-white focus:text-primary-700 focus:px-3 focus:py-2 focus:rounded focus:shadow"
		>
			{t('layout.skipToContent')}
		</a>
		<div class="sidebar-shell">
			<Sidebar {currentPath} showAdmin={isAdmin(user)} {isMobile} bind:mobileOpen={mobileNavOpen} />

			<!-- The open phone menu covers the page: nothing behind it can be reached meanwhile. -->
			<main
				id="main-content"
				inert={isMobile && mobileNavOpen}
				tabindex="-1"
				class="flex-1 min-w-0 flex flex-col bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-white outline-hidden"
			>
				<!-- Top bar -->
				<header
					class="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-3 md:px-5 flex items-center gap-2 md:gap-3 h-[52px] shrink-0"
				>
					<!-- Mobile menu button -->
					<button
						type="button"
						class="md:hidden bg-transparent border-0 cursor-pointer p-1.5 -ml-1 rounded-md text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center"
						aria-label={t('layout.openMenu')}
						aria-controls="main-nav"
						aria-expanded={mobileNavOpen}
						onclick={() => (mobileNavOpen = true)}
					>
						<BarsOutline class="w-6 h-6" />
					</button>
					<SearchBox />
					<div class="flex items-center gap-1 ml-auto">
						<QuickAdd />
						<UserMenu {user} onlogout={logout}>
							<NotificationsMenu userId={user.id} />
						</UserMenu>
					</div>
				</header>
				<OfflineBanner />
				{#key user.id}<ZoneQuestion {user} />{/key}

				<!-- Page content -->
				<div
					class="flex-1 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:p-6 sm:pb-[calc(1.5rem+env(safe-area-inset-bottom))] overflow-auto text-gray-900 dark:text-gray-100"
				>
					<div class="page-narrow h-full" data-page>
						{@render children?.()}
					</div>
				</div>
			</main>
		</div>
	{:else if isPublicRoute}
		{@render children?.()}
	{:else}
		<!-- Protected page and no session (yet): show nothing of the page. The guard above
		     redirects to sign-in once it is known that there is no session. -->
		<div
			class="min-h-dvh flex items-center justify-center bg-gray-50 dark:bg-gray-900 text-gray-500 dark:text-gray-400"
			role="status"
		>
			<p>{authSession.status === 'loading' ? t('common.loading') : t('layout.redirecting')}</p>
		</div>
	{/if}
	<ToastContainer />
	<ConfirmDialog />
	<TextConflictDialog />
	<StepUpDialog />
</ThemeProvider>
