<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { t, fmt } from '#lib/i18n/index.js';
	import { onMount } from 'svelte';
	import { apiGetAuth, apiPostAuth, apiDeleteAuth } from '#lib/api.js';
	import { Alert, Button, Card, Input, Label, Select } from 'flowbite-svelte';
	import { CalendarMonthOutline } from 'flowbite-svelte-icons';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { feedUrl, webcalUrl } from '#lib/calendar-feed.js';
	import type { CalendarFeedInfo, Project } from '#lib/types.js';
	import type { CreatedCalendarFeed } from '#lib/types-misc.js';

	let feeds = $state<CalendarFeedInfo[]>([]);
	let projects = $state<Project[]>([]);
	let loading = $state(true);
	let error = $state('');
	let name = $state('');
	let projectId = $state('');
	let createdUrl = $state('');

	function scopeOf({ projectId, project }: CalendarFeedInfo): string {
		if (projectId === null) return t('settings.calendar.allTasks');
		if (!project) return t('settings.calendar.projectGone');
		return project.archived ? t('settings.calendar.projectArchived', { name: project.name }) : project.name;
	}

	async function loadFeeds() {
		feeds = await apiGetAuth<CalendarFeedInfo[]>('/calendar-feeds');
	}

	onMount(async () => {
		try {
			const [, p] = await Promise.all([loadFeeds(), apiGetAuth<Project[]>('/projects')]);
			projects = p;
		} catch (e: unknown) {
			error = errMessage(e);
		} finally {
			loading = false;
		}
	});

	async function create(e: Event) {
		e.preventDefault();
		createdUrl = '';
		try {
			const result = await apiPostAuth<CreatedCalendarFeed>('/calendar-feeds', {
				name,
				...(projectId ? { projectId: Number(projectId) } : {})
			});
			createdUrl = feedUrl(result.rawToken, window.location.origin);
			name = '';
			projectId = '';
			await loadFeeds();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(createdUrl);
			showToast(t('settings.calendar.copied'));
		} catch {
			// Clipboard blocked: the address stays visible and selectable.
		}
	}

	async function resume(id: number) {
		try {
			await apiPostAuth(`/calendar-feeds/${id}/resume`, {});
			await loadFeeds();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}

	async function remove(feed: CalendarFeedInfo) {
		const question = t('settings.calendar.confirmRevoke', { name: feed.name });
		if (!(await confirmDialog(question, { confirmLabel: t('settings.calendar.revoke') }))) return;
		try {
			await apiDeleteAuth(`/calendar-feeds/${feed.id}`);
			await loadFeeds();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}
</script>

<PageHeader
	title={t('settings.calendar.title')}
	back={{ href: '/user/settings', label: t('settings.back') }}
/>

<!-- Same width as the other settings pages: full width, half from lg up. -->
<div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
	<div class="min-w-0">
		{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}
		{#if createdUrl}
			<Alert color="green" class="mb-4">
				<p class="font-bold mb-2">{t('settings.calendar.created')}</p>
				<code class="break-all font-mono text-sm" data-testid="feed-url">{createdUrl}</code>
				<div class="flex gap-2 flex-wrap mt-3">
					<Button size="sm" color="light" onclick={copy}>{t('settings.calendar.copy')}</Button>
					<Button size="sm" color="light" href={webcalUrl(createdUrl)}>{t('settings.calendar.open')}</Button>
				</div>
			</Alert>
		{/if}

		<Card class="max-w-none mb-4">
			<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-3">
				{t('settings.calendar.createTitle')}
			</h2>
			<form onsubmit={create} class="flex flex-wrap gap-3 items-end">
				<div class="flex-1 min-w-40">
					<Label for="feed-name" class="mb-1">{t('settings.calendar.name')}</Label>
					<Input
						id="feed-name"
						type="text"
						bind:value={name}
						placeholder={t('settings.calendar.namePlaceholder')}
						maxlength={255}
						required
					/>
				</div>
				<div class="min-w-40">
					<Label for="feed-project" class="mb-1">{t('settings.calendar.scope')}</Label>
					<Select placeholder="" id="feed-project" bind:value={projectId}>
						<option value="">{t('settings.calendar.allTasks')}</option>
						{#each projects as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}
					</Select>
				</div>
				<Button type="submit">{t('common.create')}</Button>
			</form>
			<p class="text-xs text-gray-500 dark:text-gray-400 mt-3 mb-0">{t('settings.calendar.help')}</p>
		</Card>

		{#if loading}
			<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
		{:else if feeds.length}
			<Card class="max-w-none p-0 overflow-hidden">
				{#each feeds as feed, i (feed.id)}
					<div
						class="flex items-center gap-3 px-4 py-3 {i < feeds.length - 1
							? 'border-b border-gray-100 dark:border-gray-700'
							: ''}"
					>
						<div class="flex-1 min-w-0">
							<p class="font-bold text-sm text-gray-900 dark:text-white m-0">
								{feed.name}
								<span class="ml-2 align-middle text-xs font-medium tone-gray">
									{scopeOf(feed)}
								</span>
								{#if feed.suspendedAt}
									<span class="ml-2 align-middle text-xs font-medium tone-red" data-testid="feed-suspended">
										{t('settings.calendar.suspended')}
									</span>
								{/if}
							</p>
							{#if feed.suspendedAt}
								<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
									{t('settings.calendar.suspendedHint', { date: fmt.dateTime(feed.suspendedAt) })}
								</p>
							{/if}
							<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
								{feed.lastUsedAt
									? t('settings.calendar.metaUsed', {
											prefix: feed.tokenPrefix,
											created: fmt.date(feed.createdAt),
											used: fmt.date(feed.lastUsedAt)
										})
									: t('settings.calendar.meta', {
											prefix: feed.tokenPrefix,
											created: fmt.date(feed.createdAt)
										})}
							</p>
						</div>
						{#if feed.suspendedAt}
							<Button size="sm" color="light" onclick={() => resume(feed.id)}>
								{t('settings.calendar.resume')}
							</Button>
						{/if}
						<Button size="sm" color="red" outline onclick={() => remove(feed)}>
							{t('settings.calendar.revoke')}
						</Button>
					</div>
				{/each}
			</Card>
		{:else}
			<div class="text-center py-10 text-gray-500 dark:text-gray-400">
				<CalendarMonthOutline class="w-10 h-10 mx-auto mb-2" />
				<p>{t('settings.calendar.empty')}</p>
			</div>
		{/if}
	</div>
</div>
