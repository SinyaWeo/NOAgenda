<script lang="ts">
	import { onMount } from 'svelte';
	import { apiGetAuth, apiGet } from '#lib/api.js';
	import { authSession, initializeAuth } from '#lib/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { Alert, Card } from 'flowbite-svelte';
	import { ExclamationCircleOutline, CaretRightSolid } from 'flowbite-svelte-icons';
	import CaptureCard from '#lib/components/CaptureCard.svelte';
	import InboxList from '#lib/components/InboxList.svelte';
	import CalendarView from '#lib/components/views/CalendarView.svelte';
	import { errMessage } from '#lib/errors.js';
	import { t, fmt } from '#lib/i18n/index.js';
	import { formatTaskDate } from '#lib/dates.js';
	import type { Label, Project, Quote, Task } from '#lib/types.js';

	const user = $derived(authSession.user);
	let allProjects = $state<Project[]>([]); // every project, for the quick-add choice and "move to project"
	let labels = $state<Label[]>([]); // the user's labels, for "#label" in quick add
	let projectCount = $state(0); // total, not just the few shown below
	let error = $state('');
	let upcomingTasks = $state<Task[]>([]);
	let overdueTasks = $state<Task[]>([]);
	let loading = $state(true);
	let quote = $state<Quote | null>(null);
	let inbox = $state<ReturnType<typeof InboxList> | undefined>();

	/** Something was added: the Inbox preview and the task numbers may have changed. */
	async function added() {
		await Promise.all([inbox?.reload(), refresh()]);
	}

	onMount(async () => {
		const me = user ?? (await initializeAuth());
		if (!me) {
			goto('/user/login');
			return;
		}
		await refresh();
		try {
			const q = await apiGet<Quote | null>('/quotes/random');
			quote = q;
		} catch (_) {}
	});

	async function refresh() {
		try {
			// The server does the filtering and sorting: only the few rows the page shows are fetched.
			const overdueQuery = new URLSearchParams({
				excludeDone: 'true',
				overdue: 'true',
				sort: 'dueDate',
				order: 'ASC',
				limit: '5'
			});
			const upcomingQuery = new URLSearchParams({
				excludeDone: 'true',
				sort: 'dueDate',
				order: 'ASC',
				limit: '8'
			});
			const [p, overdue, upcoming, l] = await Promise.all([
				apiGetAuth<Project[]>('/projects'),
				apiGetAuth<Task[]>(`/tasks?${overdueQuery}`),
				apiGetAuth<Task[]>(`/tasks?${upcomingQuery}`),
				apiGetAuth<Label[]>('/labels')
			]);
			labels = l;
			projectCount = p.length;
			allProjects = p;
			error = '';
			overdueTasks = overdue;
			upcomingTasks = upcoming;
		} catch (e: unknown) {
			// Do not pretend an empty dashboard: say that loading failed.
			error = errMessage(e, t('dashboard.loadFailed'));
		} finally {
			loading = false;
		}
	}
</script>

{#if loading}
	<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
{:else}
	<div>
		{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}
		<!-- Header row: date left, stat cards right -->
		<div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
			<div class="min-w-0">
				<p class="text-gray-500 dark:text-gray-400 mt-0 mb-0">
					{fmt.dateLong(new Date())}
				</p>
			</div>

			<!-- Stat cards -->
			<div class="flex gap-3 shrink-0">
				<Card class="p-4 text-center">
					<p class="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide m-0">
						{t('dashboard.stat.projects')}
					</p>
					<p class="text-2xl font-bold text-gray-900 dark:text-white mt-1 mb-0">
						{projectCount}
					</p>
				</Card>
				<Card class="p-4 text-center">
					<p class="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide m-0">
						{t('dashboard.stat.upcoming')}
					</p>
					<p class="text-2xl font-bold text-gray-900 dark:text-white mt-1 mb-0">
						{upcomingTasks.length}
					</p>
				</Card>
				{#if overdueTasks.length > 0}
					<Card class="p-4 text-center border-red-300 dark:bg-gray-800 dark:border-red-700">
						<p class="text-xs font-medium text-red-600 dark:text-red-400 uppercase tracking-wide m-0">
							{t('dashboard.stat.overdue')}
						</p>
						<p class="text-2xl font-bold text-red-600 dark:text-red-400 mt-1 mb-0">
							{overdueTasks.length}
						</p>
					</Card>
				{/if}
			</div>
		</div>

		{#if quote}
			<blockquote
				class="relative bg-white dark:bg-gray-800 border-l-4 border-primary-500 rounded-lg px-5 py-4 mb-6 shadow-sm"
			>
				<p class="text-gray-700 dark:text-gray-200 italic m-0">“{quote.text}”</p>
				{#if quote.author}
					<footer class="mt-2 text-sm text-gray-500 dark:text-gray-400">— {quote.author}</footer>
				{/if}
			</blockquote>
		{/if}

		<!-- Row 1: quick add + Inbox. Row 2: calendar + overdue (the calendar takes the full width when nothing is overdue). -->
		<div class="grid grid-cols-1 lg:grid-cols-4 gap-6 items-stretch">
			<div class="min-w-0 lg:col-span-2">
				<CaptureCard projects={allProjects} {labels} onadded={added} />
			</div>
			<Card class="max-w-none h-full lg:col-span-2">
				<div class="flex justify-between items-center mb-3">
					<h2 class="text-base font-semibold text-gray-900 dark:text-white m-0">{t('inbox.title')}</h2>
					<a
						href="/inbox"
						class="text-sm text-primary-600 dark:text-primary-400 no-underline hover:underline"
					>
						{t('dashboard.viewAll')}
						<CaretRightSolid class="w-3 h-3 inline ml-0.5" />
					</a>
				</div>
				<InboxList bind:this={inbox} projects={allProjects} limit={5} onchanged={refresh} />
			</Card>

			<div class="min-w-0 {overdueTasks.length > 0 ? 'lg:col-span-3' : 'lg:col-span-4'}">
				<!-- Upcoming tasks -->
				<Card class="max-w-none h-full">
					<div class="flex justify-between items-center mb-3">
						<h2 class="text-base font-semibold text-gray-900 dark:text-white m-0">
							{t('dashboard.upcomingTasks.title')}
						</h2>
						<a
							href="/upcoming"
							class="text-sm text-primary-600 dark:text-primary-400 no-underline hover:underline"
						>
							{t('dashboard.viewAll')}
							<CaretRightSolid class="w-3 h-3 inline ml-0.5" />
						</a>
					</div>
					<CalendarView initialMode="week" />
				</Card>
			</div>
			<!-- Overdue -->
			{#if overdueTasks.length > 0}
				<Card class="max-w-none h-full border-red-300 dark:bg-gray-800 dark:border-red-700">
					<div class="flex items-center gap-2 mb-3">
						<ExclamationCircleOutline class="w-4 h-4 text-red-500" />
						<h2 class="text-base font-semibold text-red-600 dark:text-red-400 m-0">
							{t('dashboard.overdue.title')}
						</h2>
					</div>
					{#each overdueTasks as task (task.id)}
						<div
							class="flex justify-between items-center py-1.5 border-b border-red-100 dark:border-red-800 last:border-0"
						>
							<a
								href="/tasks/{task.id}"
								class="text-sm truncate text-gray-800 dark:text-gray-200 hover:underline"
							>
								{task.title}
								<span class="text-xs text-red-500 shrink-0 ml-2">
									{formatTaskDate(task.dueDate, task.dueHasTime)}
								</span>
							</a>
						</div>
					{/each}
				</Card>
			{/if}
		</div>
	</div>
{/if}
