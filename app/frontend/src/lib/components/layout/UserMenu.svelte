<script lang="ts">
	import { showsDark } from '#lib/theme.svelte.js';
	import { singleUserMode } from '#lib/appConfig.svelte.js';
	import type { Snippet } from 'svelte';
	import { authSession, patchCurrentUser } from '#lib/auth.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { apiGetAuth, apiPostAuth, API_BASE } from '#lib/api.js';
	import { isAdmin } from '#lib/roles.js';
	import type { Team, User } from '#lib/types.js';
	import Menu from '#lib/components/Menu.svelte';
	import MenuItem from '#lib/components/MenuItem.svelte';
	import {
		MoonOutline,
		SunOutline,
		UsersGroupOutline,
		CogOutline,
		ArrowRightToBracketOutline
	} from 'flowbite-svelte-icons';

	let { user, onlogout, children }: { user: User; onlogout: () => void | Promise<void>; children?: Snippet } =
		$props();

	let userTeams = $state<Team[]>([]);

	/** Resolve a backend-relative path to a full URL */
	function resolveUrl(path: string | undefined): string {
		if (!path) return '';
		if (path.startsWith('http')) return path;
		return `${API_BASE}${path}`;
	}

	function getInitials(u: User): string {
		const name: string = u.name ?? u.username ?? 'U';
		return name
			.split(' ')
			.map((w) => w[0] ?? '')
			.join('')
			.toUpperCase()
			.slice(0, 2);
	}

	$effect(() => {
		void user.id;
		userTeams = [];
		if (singleUserMode.current) return;
		void (async () => {
			try {
				userTeams = (await apiGetAuth<Team[]>('/teams')) ?? [];
			} catch (_) {
				userTeams = [];
			}
		})();
	});

	async function toggleTheme() {
		if (!authSession.user) return;
		// From what is shown now: "system" may be either.
		const next = showsDark(authSession.user.theme) ? 'light' : 'dark';
		patchCurrentUser({ theme: next });
		document.documentElement.classList.toggle('dark', next === 'dark');
		try {
			localStorage.setItem('theme', next);
		} catch (_) {}
		try {
			await apiPostAuth('/user/settings/general', { theme: next });
		} catch (_) {}
	}
</script>

<!-- Theme toggle -->
<button
	onclick={toggleTheme}
	title={t('layout.user.toggleThemeTitle')}
	aria-label={t('layout.user.toggleTheme')}
	class="bg-transparent border-0 cursor-pointer p-1.5 rounded-md text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center"
>
	{#if !showsDark(user.theme)}
		<MoonOutline class="w-5 h-5" />
	{:else}
		<SunOutline class="w-5 h-5" />
	{/if}
</button>

<!-- Slot between the theme toggle and the avatar (the notifications bell) -->
{@render children?.()}

<!-- User menu -->
<Menu
	id="user-menu-btn"
	label={user.avatarUrl
		? t('layout.user.accountMenu')
		: `${t('layout.user.accountMenu')}: ${getInitials(user)}`}
	buttonClass="bg-transparent border-0 cursor-pointer p-0 flex items-center rounded-full"
	class="w-52"
>
	{#snippet button()}
		{#if user.avatarUrl}
			<img src={resolveUrl(user.avatarUrl)} alt="" class="w-8 h-8 rounded-full object-cover" />
		{:else}
			<!-- Not Flowbite's Avatar: that is a button of its own. -->
			<span
				aria-hidden="true"
				class="w-8 h-8 rounded-full flex items-center justify-center text-sm bg-gray-200 text-gray-700 dark:bg-gray-600 dark:text-gray-100"
			>
				{getInitials(user)}
			</span>
		{/if}
	{/snippet}
	<div class="px-4 py-3 text-sm">
		<span class="block text-sm font-semibold text-gray-900 dark:text-white">
			{user.name ?? user.username}
		</span>
		<span class="block text-xs text-gray-500 dark:text-gray-400">@{user.username}</span>
		{#if isAdmin(user)}
			<span class="inline-block mt-1 text-xs font-medium tone-red">{t('layout.user.admin')}</span>
		{/if}
	</div>
	<div class="menu-divider" role="separator"></div>
	{#if userTeams.length > 0 && !singleUserMode.current}
		<MenuItem href="/teams" class="flex items-center">
			<UsersGroupOutline class="w-4 h-4 mr-2" />{t('layout.user.teams')}
		</MenuItem>
	{/if}
	<MenuItem href="/user/settings" class="flex items-center">
		<CogOutline class="w-4 h-4 mr-2" />{t('layout.user.settings')}
	</MenuItem>
	<div class="menu-divider" role="separator"></div>
	<MenuItem onclick={onlogout} class="flex items-center text-red-700 dark:text-red-400">
		<ArrowRightToBracketOutline class="w-4 h-4 mr-2" />{t('layout.user.logout')}
	</MenuItem>
</Menu>
