<script lang="ts">
	import { singleUserMode } from '#lib/appConfig.svelte.js';
	import { appName } from '#lib/appName.svelte.js';
	import { pendingApprovals, refreshPendingApprovals } from '#lib/approvals.svelte.js';
	import Logo from '#lib/components/Logo.svelte';
	import { onMount, tick } from 'svelte';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import {
		HomeOutline,
		HomeSolid,
		FolderOutline,
		FolderSolid,
		CheckCircleOutline,
		CheckCircleSolid,
		CalendarMonthOutline,
		LightbulbOutline,
		UsersGroupOutline,
		TagOutline,
		TrashBinOutline,
		ArchiveOutline,
		ClipboardListOutline,
		FilterOutline,
		InfoCircleOutline,
		ChevronRightOutline,
		ChevronLeftOutline,
		CloseOutline,
		CogOutline,
		InboxOutline,
		InboxSolid,
		ShieldCheckOutline
	} from 'flowbite-svelte-icons';

	let {
		currentPath,
		showAdmin,
		isMobile,
		mobileOpen = $bindable(false)
	}: {
		currentPath: string;
		showAdmin: boolean;
		isMobile: boolean;
		mobileOpen?: boolean;
	} = $props();

	type Icon = typeof HomeOutline;
	interface NavItem {
		href: string;
		label: MessageKey;
		icon?: Icon; // omitted: the custom mind-map glyph
		activeIcon?: Icon;
		/** Active only on this exact path, not on pages below it (the admin overview vs. the other admin pages). */
		exact?: boolean;
		/** A number shown next to it (things waiting for the user). */
		count?: number;
	}

	const WORK: NavItem[] = [
		{ href: '/dashboard', label: 'layout.nav.dashboard', icon: HomeOutline, activeIcon: HomeSolid },
		{ href: '/inbox', label: 'layout.nav.inbox', icon: InboxOutline, activeIcon: InboxSolid },
		{ href: '/projects', label: 'layout.nav.projects', icon: FolderOutline, activeIcon: FolderSolid },
		{ href: '/tasks', label: 'layout.nav.tasks', icon: CheckCircleOutline, activeIcon: CheckCircleSolid },
		{ href: '/ideas', label: 'layout.nav.ideas', icon: LightbulbOutline },
		{ href: '/upcoming', label: 'layout.nav.upcoming', icon: CalendarMonthOutline }
	];
	const ORGANIZE: NavItem[] = [
		{ href: '/mindmap', label: 'layout.nav.mindmap' },
		{ href: '/teams', label: 'layout.nav.teams', icon: UsersGroupOutline },
		{ href: '/labels', label: 'layout.nav.labels', icon: TagOutline },
		{ href: '/filters', label: 'layout.nav.filters', icon: FilterOutline },
		{ href: '/activity', label: 'layout.nav.activity' },
		{ href: '/templates', label: 'layout.nav.templates', icon: ClipboardListOutline },
		{ href: '/archive', label: 'layout.nav.archive', icon: ArchiveOutline },
		{ href: '/trash', label: 'layout.nav.trash', icon: TrashBinOutline }
	];
	// Shown only while something of the user's API tokens waits for approval (or on its own page).
	const approvals = $derived<NavItem | null>(
		pendingApprovals.current > 0 || currentPath.startsWith('/approvals')
			? {
					href: '/approvals',
					label: 'layout.nav.approvals',
					icon: ShieldCheckOutline,
					count: pendingApprovals.current
				}
			: null
	);
	// No teams in single-user mode.
	const organize = $derived(ORGANIZE.filter((i) => !(singleUserMode.current && i.href === '/teams')));
	const ADMIN: NavItem = { href: '/admin', label: 'layout.nav.adminOverview', icon: CogOutline, exact: true };
	const AUDIT: NavItem = { href: '/admin/activity', label: 'layout.nav.auditLog' };
	const ABOUT: NavItem = { href: '/about', label: 'layout.nav.about', icon: InfoCircleOutline };

	let collapsed = $state(false);
	const compact = $derived(collapsed && !isMobile);

	onMount(() => {
		try {
			if (localStorage.getItem('nav-collapsed') === 'true') collapsed = true;
		} catch (_) {}
	});

	// Checked again on every page change: an agent may have asked meanwhile.
	$effect(() => {
		void currentPath;
		void refreshPendingApprovals();
	});

	function isActive(item: NavItem): boolean {
		if (item.exact) return currentPath.replace(/\/+$/, '') === item.href;
		return currentPath.startsWith(item.href);
	}

	let nav: HTMLElement | undefined = $state();

	/** Close the phone menu without going anywhere: back to the button that opened it. */
	async function closeDrawer() {
		mobileOpen = false;
		await tick(); // the page behind it takes the focus again only now
		document
			.querySelector<HTMLElement>('[aria-controls="main-nav"][aria-expanded="false"]:not(#main-nav *)')
			?.focus();
	}

	$effect(() => {
		if (isMobile && mobileOpen) nav?.querySelector<HTMLElement>('[data-drawer-close]')?.focus();
	});

	function toggleSidebar() {
		collapsed = !collapsed;
		try {
			localStorage.setItem('nav-collapsed', String(collapsed));
		} catch (_) {}
	}
</script>

{#snippet navItem(item: NavItem)}
	{const active = $derived(isActive(item))}
	{const Icon = $derived(active && item.activeIcon ? item.activeIcon : item.icon)}
	<li>
		<a
			href={item.href}
			class={['nav-link', { active }]}
			aria-current={active ? 'page' : undefined}
			title={compact ? t(item.label) : undefined}
			aria-label={compact ? t(item.label) : undefined}
		>
			<span class="nav-icon">
				{#if Icon}
					<Icon class="w-5 h-5" />
				{:else}
					<svg
						xmlns="http://www.w3.org/2000/svg"
						class="w-5 h-5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						stroke-width="1.5"
					>
						<circle cx="12" cy="12" r="2" fill="currentColor"></circle>
						<circle cx="4" cy="6" r="2" fill="currentColor"></circle>
						<circle cx="20" cy="6" r="2" fill="currentColor"></circle>
						<circle cx="4" cy="18" r="2" fill="currentColor"></circle>
						<circle cx="20" cy="18" r="2" fill="currentColor"></circle>
						<line x1="12" y1="10" x2="4" y2="8" stroke="currentColor"></line>
						<line x1="12" y1="10" x2="20" y2="8" stroke="currentColor"></line>
						<line x1="12" y1="14" x2="4" y2="16" stroke="currentColor"></line>
						<line x1="12" y1="14" x2="20" y2="16" stroke="currentColor"></line>
					</svg>
				{/if}
			</span>
			{#if !compact}<span>{t(item.label)}</span>{/if}
			{#if item.count}
				<span
					class="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-red-600 text-white text-xs font-semibold flex items-center justify-center"
					aria-label={t('layout.nav.waiting', { count: item.count })}
				>
					{item.count}
				</span>
			{/if}
		</a>
	</li>
{/snippet}

{#snippet sectionTitle(title: string)}
	{#if !compact}
		<li
			class="px-3 mt-4 mb-1 text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wider select-none"
		>
			{title}
		</li>
	{/if}
{/snippet}

<!-- Dim the page behind the mobile drawer; clicking it closes the drawer -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="mobile-backdrop {mobileOpen ? 'open' : ''}" onclick={closeDrawer}></div>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && isMobile && mobileOpen) void closeDrawer();
	}}
/>

<nav
	bind:this={nav}
	inert={isMobile && !mobileOpen}
	aria-label={t('layout.nav.main')}
	id="main-nav"
	class="sidebar-nav {compact ? 'sidebar-collapsed' : 'sidebar-expanded'} {mobileOpen ? 'mobile-open' : ''}"
>
	<div class="sidebar-brand">
		{#if !compact}
			<a
				href="/dashboard"
				class="flex items-center gap-2 brand-text font-bold text-base no-underline whitespace-nowrap overflow-hidden flex-1"
			>
				<Logo size={28} /><span class="truncate">{appName.current}</span>
			</a>
		{/if}
		<button
			onclick={toggleSidebar}
			title={compact ? t('layout.nav.expand') : t('layout.nav.collapse')}
			aria-label={compact ? t('layout.nav.expand') : t('layout.nav.collapse')}
			aria-expanded={!compact}
			aria-controls="main-nav"
			class="hidden md:flex bg-transparent border-0 text-slate-500 dark:text-slate-400 cursor-pointer p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 items-center"
		>
			{#if compact}
				<ChevronRightOutline class="w-5 h-5" />
			{:else}
				<ChevronLeftOutline class="w-5 h-5" />
			{/if}
		</button>
		<button
			type="button"
			data-drawer-close
			onclick={closeDrawer}
			aria-label={t('layout.closeMenu')}
			class="md:hidden bg-transparent border-0 text-slate-500 dark:text-slate-400 cursor-pointer p-2 rounded hover:bg-black/5 dark:hover:bg-white/10 flex items-center"
		>
			<CloseOutline class="w-5 h-5" />
		</button>
	</div>

	<ul class="nav-list">
		{@render sectionTitle(t('layout.nav.work'))}
		{#each WORK as item (item.href)}{@render navItem(item)}{/each}
		{#if approvals}{@render navItem(approvals)}{/if}
		{@render sectionTitle(t('layout.nav.organize'))}
		{#each organize as item (item.href)}{@render navItem(item)}{/each}
		{#if showAdmin}
			{@render sectionTitle(t('layout.nav.admin'))}
			{@render navItem(ADMIN)}
			{@render navItem(AUDIT)}
		{/if}
		<li class="nav-spacer"></li>
		{@render navItem(ABOUT)}
	</ul>
</nav>
