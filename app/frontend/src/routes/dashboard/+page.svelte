<script lang="ts">
	import PageTitle from '#lib/components/PageTitle.svelte';
	import ChecklistCount from '#lib/components/task/ChecklistCount.svelte';
	import { onMount } from 'svelte';
	import { apiGetAuth, apiGet } from '#lib/api.js';
	import { authSession, initializeAuth, userTimeZone } from '#lib/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { Alert, Card } from 'flowbite-svelte';
	import { ExclamationCircleOutline, CaretRightSolid } from 'flowbite-svelte-icons';
	import CaptureCard from '#lib/components/CaptureCard.svelte';
	import FirstSteps from '#lib/components/FirstSteps.svelte';
	import InboxList from '#lib/components/InboxList.svelte';
	import CalendarView from '#lib/components/views/CalendarView.svelte';
	import { errMessage } from '#lib/errors.js';
	import { t, fmt } from '#lib/i18n/index.js';
	import { criteriaToQuery } from '#lib/filters.js';
	import { formatTaskDate } from '#lib/dates.js';
	import type { Label, Project, Quote, Task } from '#lib/types.js';

	const user = $derived(authSession.user);
	let allProjects = $state<Project[]>([]); // every project, for the quick-add choice and "move to project"
	let labels = $state<Label[]>([]); // the user's labels, for "#label" in quick add
	let projectCount = $state(0); // total, not just the few shown below
	let error = $state('');
	/** Open tasks due in the next 7 days, and all that are past due (the card below names the first few). */
	let upcomingCount = $state(0);
	let overdueCount = $state(0);
	let overdueTasks = $state<Task[]>([]);
	let loading = $state(true);
	/** No project and no task yet. */
	let nothingYet = $state(false);
	let quote = $state<Quote | null>(null);
	let inbox = $state<ReturnType<typeof InboxList> | undefined>();
	let inboxCount = $state(0); // reported by the Inbox preview, which loads the items anyway

	/** For the calendar, which loads its tasks itself. */
	let calendarVersion = $state(0);

	/** Something was added: the Inbox preview and the task numbers may have changed. */
	async function added() {
		calendarVersion++;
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
			const upcomingQuery = criteriaToQuery({ due: 'week', hideDone: true }, userTimeZone());
			const [p, overdue, overdueTotal, upcoming, l] = await Promise.all([
				apiGetAuth<Project[]>('/projects'),
				apiGetAuth<Task[]>(`/tasks?${overdueQuery}`),
				apiGetAuth<{ total: number }>('/tasks/count?excludeDone=true&overdue=true'),
				apiGetAuth<{ total: number }>(`/tasks/count?${upcomingQuery}`),
				apiGetAuth<Label[]>('/labels')
			]);
			labels = l;
			projectCount = p.length;
			allProjects = p;
			error = '';
			overdueTasks = overdue;
			overdueCount = overdueTotal.total;
			upcomingCount = upcoming.total;
			// Asked only of accounts without a project: most are not new.
			nothingYet = !p.length && (await apiGetAuth<{ total: number }>('/tasks/count')).total === 0;
		} catch (e: unknown) {
			// Do not pretend an empty dashboard: say that loading failed.
			error = errMessage(e, t('dashboard.loadFailed'));
		} finally {
			loading = false;
		}
	}
</script>

<!-- One stat card. `tone`: blue number (Inbox), red label, number and border (Overdue), or plain. -->
{#snippet stat(
	label: string,
	value: number,
	tone: 'plain' | 'blue' | 'red' = 'plain',
	testid?: string,
	hint: string = label
)}
	<Card
		class={[
			'flex-1 sm:flex-none min-w-0 sm:w-auto sm:min-w-24 px-1 py-2 sm:p-4 text-center',
			tone === 'red' && 'border-red-300 dark:border-red-700'
		]}
	>
		<p
			class={[
				'text-[0.6875rem] sm:text-xs font-medium sm:uppercase sm:tracking-wide m-0 truncate',
				tone === 'red' ? 'text-red-700 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'
			]}
			title={hint}
		>
			{label}
		</p>
		<p
			class={[
				'text-xl sm:text-2xl font-bold mt-0.5 sm:mt-1 mb-0',
				tone === 'blue' && 'tone-blue',
				tone === 'red' && 'text-red-700 dark:text-red-400',
				tone === 'plain' && 'text-gray-900 dark:text-white'
			]}
			data-testid={testid}
		>
			{value}
		</p>
	</Card>
{/snippet}

<PageTitle title={t('layout.title.dashboard')} />
<h1 class="sr-only">{t('layout.title.dashboard')}</h1>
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

			<!-- Stat cards: one line at any width, compact on phones -->
			<div class="flex gap-2 sm:gap-3 shrink-0 w-full sm:w-auto" data-testid="stats">
				{@render stat(t('dashboard.stat.inbox'), inboxCount, 'blue', 'stat-inbox')}
				{@render stat(t('dashboard.stat.projects'), projectCount)}
				{@render stat(
					t('dashboard.stat.upcoming'),
					upcomingCount,
					'plain',
					'stat-upcoming',
					t('dashboard.stat.upcomingHint')
				)}
				{#if overdueCount > 0}
					{@render stat(t('dashboard.stat.overdue'), overdueCount, 'red', 'stat-overdue')}
				{/if}
			</div>
		</div>

		{#if nothingYet && inboxCount === 0}<FirstSteps />{/if}

		{#if quote?.text}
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
						class="text-sm text-primary-700 dark:text-primary-400 no-underline hover:underline"
					>
						{t('dashboard.viewAll')}
						<CaretRightSolid class="w-3 h-3 inline ml-0.5" />
					</a>
				</div>
				<InboxList
					bind:this={inbox}
					bind:count={inboxCount}
					projects={allProjects}
					limit={5}
					onchanged={refresh}
				/>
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
							class="text-sm text-primary-700 dark:text-primary-400 no-underline hover:underline"
						>
							{t('dashboard.viewAll')}
							<CaretRightSolid class="w-3 h-3 inline ml-0.5" />
						</a>
					</div>
					<CalendarView initialMode="week" version={calendarVersion} />
				</Card>
			</div>
			<!-- Overdue -->
			{#if overdueTasks.length > 0}
				<Card class="max-w-none h-full border-red-300 dark:bg-gray-800 dark:border-red-700">
					<div class="flex items-center gap-2 mb-3">
						<ExclamationCircleOutline class="w-4 h-4 text-red-700 dark:text-red-400" />
						<h2 class="text-base font-semibold text-red-700 dark:text-red-400 m-0">
							{t('dashboard.overdue.title')}
						</h2>
						<a
							href="/tasks?due=overdue"
							class="ml-auto text-sm text-primary-700 dark:text-primary-400 no-underline hover:underline"
						>
							{t('dashboard.viewAll')}
							<CaretRightSolid class="w-3 h-3 inline ml-0.5" />
						</a>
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
								<ChecklistCount {task} class="ml-1" />
								<span class="text-xs text-red-700 dark:text-red-400 shrink-0 ml-2">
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
