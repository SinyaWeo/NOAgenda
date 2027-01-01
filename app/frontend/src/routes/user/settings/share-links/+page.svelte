<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { onMount } from 'svelte';
	import { Alert, Button, Card } from 'flowbite-svelte';
	import { GlobeOutline } from 'flowbite-svelte-icons';
	import { apiDeleteAuth, apiGetAuth } from '#lib/api.js';
	import { publicShareLinks } from '#lib/appConfig.svelte.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { fmt, t } from '#lib/i18n/index.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { MyShareLink } from '#lib/types-misc.js';

	let links = $state<MyShareLink[]>([]);
	let loading = $state(true);
	let error = $state('');

	async function load() {
		links = await apiGetAuth<MyShareLink[]>('/share-links');
	}

	onMount(async () => {
		try {
			await load();
		} catch (e: unknown) {
			error = errMessage(e);
		} finally {
			loading = false;
		}
	});

	async function revoke(link: MyShareLink) {
		if (!(await confirmDialog(t('share.revokeConfirm'), { confirmLabel: t('share.revoke') }))) return;
		try {
			await apiDeleteAuth(`/share-links/${link.id}`);
			showToast(t('share.revoked'));
			await load();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}

	const expired = (link: MyShareLink) => link.expiresAt !== null && new Date(link.expiresAt) <= new Date();
	const href = (link: MyShareLink) => `/${link.nodeType === 'project' ? 'projects' : 'tasks'}/${link.nodeId}`;
</script>

<PageHeader
	title={t('settings.shareLinks.title')}
	back={{ href: '/user/settings', label: t('settings.back') }}
/>

<div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
	<div class="min-w-0">
		{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}
		{#if !publicShareLinks.current}<Alert color="yellow" class="mb-4">{t('share.disabled')}</Alert>{/if}
		<p class="text-sm text-gray-500 dark:text-gray-400 mt-0 mb-4">{t('settings.shareLinks.help')}</p>

		{#if loading}
			<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
		{:else if links.length}
			<Card class="max-w-none p-0 overflow-hidden">
				{#each links as link, i (link.id)}
					<div
						class="flex items-center gap-3 px-4 py-3 {i < links.length - 1
							? 'border-b border-gray-100 dark:border-gray-700'
							: ''}"
					>
						<div class="flex-1 min-w-0">
							<p class="font-bold text-sm text-gray-900 dark:text-white m-0 break-words">
								<a href={href(link)} class="hover:underline">{link.nodeTitle ?? `#${link.nodeId}`}</a>
								<span class="ml-2 align-middle text-xs font-medium tone-gray">
									{t(link.nodeType === 'project' ? 'share.item.project' : 'share.item.task')}
								</span>
							</p>
							<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
								{t('share.meta', { prefix: link.tokenPrefix, created: fmt.date(link.createdAt) })}
								·
								{#if link.expiresAt}
									<span class={expired(link) ? 'tone-red' : ''}>
										{expired(link)
											? t('share.expired', { date: fmt.dateTime(link.expiresAt) })
											: t('share.expires', { date: fmt.dateTime(link.expiresAt) })}
									</span>
								{:else}
									{t('share.noExpiry')}
								{/if}
								·
								{link.lastUsedAt
									? t('share.used', { date: fmt.dateTime(link.lastUsedAt) })
									: t('share.neverUsed')}
							</p>
							{#if link.includesDocuments}
								<p class="text-xs text-gray-500 dark:text-gray-400 m-0">{t('share.showsDocuments')}</p>
							{/if}
							{#if !link.active}
								<p class="text-xs m-0 tone-red">{t('share.inactive')}</p>
							{/if}
						</div>
						<Button size="sm" color="red" outline onclick={() => revoke(link)}>{t('share.revoke')}</Button>
					</div>
				{/each}
			</Card>
		{:else}
			<div class="text-center py-10 text-gray-500 dark:text-gray-400">
				<GlobeOutline class="w-10 h-10 mx-auto mb-2" />
				<p>{t('settings.shareLinks.empty')}</p>
			</div>
		{/if}
	</div>
</div>
