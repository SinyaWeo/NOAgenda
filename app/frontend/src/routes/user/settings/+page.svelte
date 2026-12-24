<script lang="ts">
	import PageTitle from '#lib/components/PageTitle.svelte';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import type { Component } from 'svelte';
	import { authSession } from '#lib/auth.svelte.js';
	import { isAdmin } from '#lib/roles.js';
	import { Card } from 'flowbite-svelte';
	import {
		UserCircleOutline,
		ApiKeyOutline,
		CalendarMonthOutline,
		DesktopPcOutline,
		ShieldCheckOutline,
		LinkOutline,
		BellRingOutline,
		ArrowDownToBracketOutline,
		ArrowUpFromBracketOutline,
		TrashBinOutline,
		QuoteOutline,
		GlobeOutline
	} from 'flowbite-svelte-icons';

	const me = $derived(authSession.user);

	const sections = [
		{
			href: '/user/settings/profile',
			icon: UserCircleOutline,
			labelKey: 'settings.section.profile',
			descKey: 'settings.section.profile.desc'
		},
		{
			href: '/user/settings/api-tokens',
			icon: ApiKeyOutline,
			labelKey: 'settings.section.apiTokens',
			descKey: 'settings.section.apiTokens.desc'
		},
		{
			href: '/user/settings/calendar',
			icon: CalendarMonthOutline,
			labelKey: 'settings.section.calendar',
			descKey: 'settings.section.calendar.desc'
		},
		{
			href: '/user/settings/share-links',
			icon: GlobeOutline,
			labelKey: 'settings.section.shareLinks',
			descKey: 'settings.section.shareLinks.desc'
		},
		{
			href: '/user/settings/security',
			icon: ShieldCheckOutline,
			labelKey: 'settings.section.security',
			descKey: 'settings.section.security.desc'
		},
		{
			href: '/user/settings/sessions',
			icon: DesktopPcOutline,
			labelKey: 'settings.section.sessions',
			descKey: 'settings.section.sessions.desc'
		},
		{
			href: '/user/settings/webhooks',
			icon: LinkOutline,
			labelKey: 'settings.section.webhooks',
			descKey: 'settings.section.webhooks.desc'
		},
		{
			href: '/user/settings/channels',
			icon: BellRingOutline,
			labelKey: 'settings.section.channels',
			descKey: 'settings.section.channels.desc'
		},
		{
			href: '/user/settings/import',
			icon: ArrowUpFromBracketOutline,
			labelKey: 'settings.section.import',
			descKey: 'settings.section.import.desc'
		},
		{
			href: '/user/settings/data-export',
			icon: ArrowDownToBracketOutline,
			labelKey: 'settings.section.dataExport',
			descKey: 'settings.section.dataExport.desc'
		},
		{
			href: '/user/settings/deletion',
			icon: TrashBinOutline,
			labelKey: 'settings.section.deletion',
			descKey: 'settings.section.deletion.desc',
			danger: true
		}
	] satisfies {
		href: string;
		icon: Component<{ class?: string }>;
		labelKey: MessageKey;
		descKey: MessageKey;
		danger?: true;
	}[];
</script>

<PageTitle title={t('layout.title.settings')} />

<h1 class="text-2xl font-bold text-gray-900 dark:text-white mb-4">{t('settings.title')}</h1>

<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-stretch">
	{#each sections as s (s.href)}
		<a href={s.href} class="no-underline h-full">
			<Card
				class="hover:shadow-md transition-shadow cursor-pointer h-full {s.danger
					? 'border-red-200 dark:border-red-800'
					: ''}"
			>
				<div class="flex items-center gap-3">
					<s.icon
						class="w-8 h-8 shrink-0 {s.danger
							? 'text-red-700 dark:text-red-400'
							: 'text-primary-700 dark:text-primary-400'}"
					/>
					<div>
						<p
							class="font-semibold m-0 {s.danger
								? 'text-red-700 dark:text-red-400'
								: 'text-gray-900 dark:text-white'}"
						>
							{t(s.labelKey)}
						</p>
						<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t(s.descKey)}</p>
					</div>
				</div>
			</Card>
		</a>
	{/each}
</div>

{#if isAdmin(me)}
	<h2 class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mt-8 mb-3">
		{t('settings.admin')}
	</h2>
	<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-stretch">
		<a href="/admin/quotes" class="no-underline h-full">
			<Card class="hover:shadow-md transition-shadow cursor-pointer h-full">
				<div class="flex items-center gap-3">
					<QuoteOutline class="w-8 h-8 shrink-0 text-primary-700 dark:text-primary-400" />
					<div>
						<p class="font-semibold m-0 text-gray-900 dark:text-white">
							{t('settings.quotes.title')}
						</p>
						<p class="text-sm text-gray-500 dark:text-gray-400 m-0">
							{t('settings.quotes.desc')}
						</p>
					</div>
				</div>
			</Card>
		</a>
	</div>
{/if}
