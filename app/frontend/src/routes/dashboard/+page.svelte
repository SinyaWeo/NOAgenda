<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { apiGetAuth, apiPostAuth, apiGet } from '#lib/api.js';
	import { authSession, initializeAuth, userTimeZone } from '#lib/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { Alert, Button, Card, Input, Select, Textarea } from 'flowbite-svelte';
	import { ExclamationCircleOutline, CaretRightSolid } from 'flowbite-svelte-icons';
	import NotesCard from '#lib/components/NotesCard.svelte';
	import QuickAddSuggestions from '#lib/components/QuickAddSuggestions.svelte';
	import CalendarView from '#lib/components/views/CalendarView.svelte';
	import { showToast } from '#lib/toast.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { t, fmt } from '#lib/i18n/index.js';
	import { formatTaskDate } from '#lib/dates.js';
	import {
		MAX_TASK_TITLE,
		needsTextarea,
		parseQuickAdd,
		taskTitles,
		type QuickAddResult
	} from '#lib/quick-add.js';
	import { describeRepeat } from '#lib/repeat.js';
	import type { Label, Project, Quote, Task } from '#lib/types.js';
	import { labelTitle } from '#lib/labels.js';

	const user = $derived(authSession.user);
	let allProjects = $state<Project[]>([]); // every project, for the quick-add choice
	let labels = $state<Label[]>([]); // the user's labels, for "#label" in quick add
	let projectCount = $state(0); // total, not just the few shown below
	let error = $state('');
	let upcomingTasks = $state<Task[]>([]);
	let overdueTasks = $state<Task[]>([]);
	let loading = $state(true);
	let quote = $state<Quote | null>(null);

	let quickText = $state('');
	let quickProjectId = $state('');
	let adding = $state(false);
	// A single-line input until the text needs more room; then a text area, which stays until the text is cleared.
	let multiline = $state(false);
	let quickArea = $state<HTMLTextAreaElement | undefined>();
	let quickInput = $state<HTMLInputElement | undefined>();
	let suggest = $state<ReturnType<typeof QuickAddSuggestions> | undefined>();
	const syncSuggest = () => suggest?.sync();

	/** Projects as quick add matches and suggests them. */
	const projectChoices = $derived(allProjects.map((p) => ({ id: p.id, name: p.name ?? '' })));
	/** Each line as it will be created: "tomorrow !3 #label +Project every week" become fields. */
	const parsedLines = $derived.by(() => {
		const ctx = {
			now: new Date(),
			timeZone: userTimeZone(),
			labels,
			projects: projectChoices
		};
		return taskTitles(quickText).map((line) => parseQuickAdd(line, ctx));
	});
	const hasTokens = (r: QuickAddResult) =>
		!!(r.dueDate || r.priority || r.labelIds.length || r.projectId || r.repeat);
	const labelTitleById = (id: number) => {
		const l = labels.find((x) => x.id === id);
		return l ? labelTitle(l) : '';
	};
	const projectName = (id: number) => allProjects.find((p) => p.id === id)?.name ?? '';

	$effect(() => {
		if (!quickText) multiline = false;
		else if (!multiline && needsTextarea(quickText)) {
			multiline = true;
			tick().then(() => {
				quickArea?.focus();
				quickArea?.setSelectionRange(quickText.length, quickText.length);
			});
		}
	});

	/** A single-line input drops line breaks, so a paste with some (and Shift+Enter) is inserted by hand. */
	function insertAtCaret(el: HTMLInputElement, text: string) {
		const start = el.selectionStart ?? quickText.length;
		const end = el.selectionEnd ?? start;
		quickText = quickText.slice(0, start) + text + quickText.slice(end);
	}
	function onQuickPaste(e: ClipboardEvent) {
		const pasted = e.clipboardData?.getData('text') ?? '';
		if (!/[\r\n]/.test(pasted)) return;
		e.preventDefault();
		insertAtCaret(e.currentTarget as HTMLInputElement, pasted.replace(/\r\n?/g, '\n'));
	}
	function onQuickKeydown(e: KeyboardEvent) {
		if (suggest?.keydown(e)) return;
		if (e.key !== 'Enter' || !e.shiftKey) return;
		e.preventDefault();
		insertAtCaret(e.currentTarget as HTMLInputElement, '\n');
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

	/** One task per line, in order. Lines already added are removed from the box if a later one fails. */
	async function quickAddTasks() {
		const titles = taskTitles(quickText);
		const lines = parsedLines;
		if (!lines.length) return;
		if (lines.some((l) => l.title.length > MAX_TASK_TITLE)) {
			showToast(t('dashboard.quickAdd.lineTooLong', { max: MAX_TASK_TITLE }), 'error');
			return;
		}
		adding = true;
		let done = 0;
		try {
			for (const line of lines) {
				const projectId = line.projectId ?? (quickProjectId ? Number(quickProjectId) : null);
				const created = await apiPostAuth<Task>('/tasks', {
					title: line.title,
					...(projectId ? { project: { id: projectId } } : {}),
					...(line.dueDate ? { dueDate: line.dueDate, dueHasTime: line.dueHasTime } : {}),
					...(line.priority ? { priority: line.priority } : {}),
					...(line.repeat
						? {
								repeatMode: line.repeat.repeatMode,
								repeatAfter: line.repeat.repeatAfter,
								...(line.repeat.repeatWeekdays ? { repeatWeekdays: line.repeat.repeatWeekdays } : {})
							}
						: {})
				});
				done++;
				for (const labelId of line.labelIds) await apiPostAuth(`/tasks/${created.id}/labels`, { labelId });
			}
			quickText = '';
		} catch (e: unknown) {
			quickText = titles.slice(done).join('\n');
			showToast(errMessage(e, t('dashboard.quickAdd.failed')), 'error');
		} finally {
			adding = false;
			if (done) await refresh();
		}
	}

	/** The whole text, line breaks included, as one private idea (under the chosen project, if any). */
	async function quickAddIdea() {
		const text = quickText.trim();
		if (!text) return;
		adding = true;
		try {
			await apiPostAuth('/ideas', {
				text,
				...(quickProjectId ? { projectId: Number(quickProjectId) } : {})
			});
			quickText = '';
			showToast(t('dashboard.quickAdd.ideaAdded'));
		} catch (e: unknown) {
			showToast(errMessage(e, t('dashboard.quickAdd.ideaFailed')), 'error');
		} finally {
			adding = false;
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

		<!-- Row 1: notes + quick add. Row 2: calendar + overdue (the calendar takes the full width when nothing is overdue). -->
		<div class="grid grid-cols-1 lg:grid-cols-4 gap-6 items-stretch">
			<div class="min-w-0 lg:col-span-2"><NotesCard onconverted={refresh} /></div>
			<!-- Quick add: a task per line, or one idea -->
			<Card class="max-w-none h-full lg:col-span-2">
				<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-3">
					{t('dashboard.quickAdd.title')}
				</h2>
				<p class="text-sm whitespace-pre-line text-gray-500 dark:text-gray-400 -mt-2 mb-3">
					{t('dashboard.quickAdd.hint')}
				</p>
				<form
					onsubmit={(e) => {
						e.preventDefault();
						quickAddTasks();
					}}
					class="flex flex-col gap-2"
				>
					<div class="relative">
						{#if multiline}
							<Textarea
								bind:value={quickText}
								bind:elementRef={quickArea}
								{...suggest?.aria()}
								onkeydown={(e: KeyboardEvent) => suggest?.keydown(e)}
								oninput={syncSuggest}
								onclick={syncSuggest}
								onkeyup={syncSuggest}
								onfocus={syncSuggest}
								onblur={() => suggest?.close()}
								rows={4}
								placeholder={t('dashboard.quickAdd.placeholder')}
								aria-label={t('dashboard.quickAdd.placeholder')}
								class="w-full"
							/>
						{:else}
							<Input
								type="text"
								bind:value={quickText}
								bind:elementRef={quickInput}
								{...suggest?.aria()}
								onpaste={onQuickPaste}
								onkeydown={onQuickKeydown}
								oninput={syncSuggest}
								onclick={syncSuggest}
								onkeyup={syncSuggest}
								onfocus={syncSuggest}
								onblur={() => suggest?.close()}
								placeholder={t('dashboard.quickAdd.placeholder')}
								aria-label={t('dashboard.quickAdd.placeholder')}
								class="w-full"
							/>
						{/if}
						<QuickAddSuggestions
							bind:this={suggest}
							bind:text={quickText}
							el={multiline ? quickArea : quickInput}
							{labels}
							projects={projectChoices}
							id="quick-add"
						/>
					</div>
					{#if parsedLines.some(hasTokens)}
						<ul class="list-none p-0 m-0 flex flex-col gap-1 text-xs" aria-live="polite">
							{#each parsedLines as line, i (i)}
								{#if hasTokens(line)}
									<li class="flex flex-wrap gap-x-3 gap-y-0.5 text-gray-600 dark:text-gray-300">
										<span class="font-medium text-gray-900 dark:text-white">{line.title}</span>
										{#if line.dueDate}<span>
												{formatTaskDate(line.dueDate, line.dueHasTime)}
											</span>{/if}
										{#if line.priority}<span data-priority={line.priority}>
												{t(`common.priority.${line.priority as 1 | 2 | 3 | 4 | 5}`)}
											</span>{/if}
										{#if line.repeat}<span>{describeRepeat(line.repeat)}</span>{/if}
										{#if line.projectId}<span>{projectName(line.projectId)}</span>{/if}
										{#each line.labelIds as id (id)}<span>#{labelTitleById(id)}</span>{/each}
									</li>
								{/if}
							{/each}
						</ul>
					{/if}
					<Select
						placeholder=""
						bind:value={quickProjectId}
						aria-label={t('common.field.project')}
						class="w-full"
					>
						<option value="">{t('dashboard.quickAdd.noProject')}</option>
						{#each allProjects as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}
					</Select>
					<div class="flex gap-2 flex-wrap">
						<Button type="button" onclick={quickAddTasks} disabled={adding || !taskTitles(quickText).length}>
							{adding ? t('dashboard.quickAdd.adding') : t('dashboard.quickAdd.addTasks')}
						</Button>
						<Button type="button" color="light" onclick={quickAddIdea} disabled={adding || !quickText.trim()}>
							{t('dashboard.quickAdd.addIdea')}
						</Button>
					</div>
					<details class="text-xs text-gray-500 dark:text-gray-400">
						<summary class="cursor-pointer">{t('dashboard.quickAdd.syntaxTitle')}</summary>
						<p class="whitespace-pre-line mt-1 mb-0">{t('dashboard.quickAdd.syntax')}</p>
					</details>
				</form>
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
