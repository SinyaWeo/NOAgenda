<script lang="ts">
	import { giveBack } from '#lib/draft.js';
	import { apiWriteQueued, isQueued, prepareWrite, type PreparedWrite } from '#lib/outbox.svelte.js';
	import { userTimeZone } from '#lib/auth.svelte.js';
	import { Button, Card, Textarea } from 'flowbite-svelte';
	import QuickAddSuggestions from '#lib/components/QuickAddSuggestions.svelte';
	import { showToast } from '#lib/toast.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import { formatTaskDate } from '#lib/dates.js';
	import {
		MAX_TASK_TITLE,
		parseQuickAdd,
		projectChoices,
		taskTitles,
		type QuickAddResult
	} from '#lib/quick-add.js';
	import { describeRepeat } from '#lib/repeat.js';
	import type { Label, Project, Task } from '#lib/types.js';
	import { labelTitle } from '#lib/labels.js';

	/**
	 * One input for everything: Enter is a new line, the buttons decide what it becomes: one task (with several
	 * lines, the first is its title and the whole text, first line included, its description), one task per line, or the whole text as one
	 * idea. The project comes only from a `+Project` token (a task: on its own line; an idea: the first one in the
	 * text); without one the result goes to the Inbox. Ctrl/Cmd+Enter is the first button (one task).
	 */
	let {
		projects,
		labels,
		onadded
	}: {
		projects: Project[];
		labels: Label[];
		/** Called after something was saved, so the page can refresh what it shows. */
		onadded?: () => void;
	} = $props();

	let text = $state('');
	let adding = $state(false);
	let area = $state<HTMLTextAreaElement | undefined>();
	let suggest = $state<ReturnType<typeof QuickAddSuggestions> | undefined>();
	const syncSuggest = () => suggest?.sync();

	/** Projects as quick add matches them: an idea may go to any of them, a task only where the user may write. */
	const choices = $derived(projectChoices(projects));
	const writable = $derived.by(() => {
		const ids = new Set(
			projects.filter((p) => p.access === 'write' || p.access === 'admin').map((p) => p.id)
		);
		return choices.filter((c) => ids.has(c.id));
	});
	const parse = (known: typeof choices) => {
		const ctx = { now: new Date(), timeZone: userTimeZone(), labels, projects: known };
		return taskTitles(text).map((line) => parseQuickAdd(line, ctx));
	};
	/** Each line as it will be created as a task: "tomorrow !3 #label +Project every week" become fields. */
	const parsedLines = $derived(parse(writable));
	const hasTokens = (r: QuickAddResult) =>
		!!(r.dueDate || r.priority || r.labelIds.length || r.projectId || r.repeat);
	const labelTitleById = (id: number) => {
		const l = labels.find((x) => x.id === id);
		return l ? labelTitle(l) : '';
	};
	const projectName = (id: number) => projects.find((p) => p.id === id)?.name ?? '';
	/** An idea's project: the first `+Project` token in the text, else none (Inbox). */
	const ideaProject = $derived(parse(choices).find((l) => l.projectId)?.projectId ?? null);
	/** More than one non-empty line: offer one task per line next to a single task. */
	const multiline = $derived(parsedLines.length > 1);

	function onKeydown(e: KeyboardEvent) {
		if (suggest?.keydown(e)) return;
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			void addSingleTask();
		}
	}

	/** One task per line, in order. Lines already added are removed from the box if a later one fails. */
	async function addTasks() {
		const titles = taskTitles(text);
		await createTasks(
			parsedLines.map((line) => ({ line })),
			(done) => titles.slice(done).join('\n')
		);
	}

	/**
	 * One task: the first line (quick add tokens read) is the title; with several lines the description is that
	 * title followed by the lines below the first.
	 */
	async function addSingleTask() {
		const [first] = parsedLines;
		if (!first) return;
		const rest = text
			.trim()
			.split(/\r\n|\r|\n/)
			.slice(1);
		const description = multiline ? [first.title, ...rest].join('\n').trim() : '';
		const kept = text;
		await createTasks([{ line: first, ...(description ? { description } : {}) }], () => kept);
	}

	/**
	 * Create the tasks in order. If one fails, the box is set to `remaining(created so far)` so nothing is lost
	 * and nothing is added twice.
	 */
	async function createTasks(
		items: { line: QuickAddResult; description?: string }[],
		remaining: (done: number) => string
	) {
		if (!items.length || adding) return;
		if (items.some(({ line }) => line.title.length > MAX_TASK_TITLE)) {
			showToast(t('dashboard.quickAdd.lineTooLong', { max: MAX_TASK_TITLE }), 'error');
			return;
		}
		adding = true;
		let done = 0;
		let toInbox = false;
		let queued = false;
		// What is typed from now on is the next one.
		text = '';
		// All of them are kept on this device from now on, also those whose turn comes later.
		let writes: PreparedWrite<Task>[] = [];
		try {
			writes = items.map(({ line, description }) => {
				const target = line.projectId;
				return prepareWrite<Task>('POST', '/tasks', {
					title: line.title,
					...(description ? { description } : {}),
					...(target ? { project: { id: target } } : { inbox: true }),
					...(line.dueDate ? { dueDate: line.dueDate, dueHasTime: line.dueHasTime } : {}),
					...(line.priority ? { priority: line.priority } : {}),
					...(line.labelIds.length ? { labelIds: line.labelIds } : {}),
					...(line.repeat
						? {
								repeatMode: line.repeat.repeatMode,
								repeatAfter: line.repeat.repeatAfter,
								...(line.repeat.repeatWeekdays ? { repeatWeekdays: line.repeat.repeatWeekdays } : {})
							}
						: {})
				});
			});
			for (const [i, write] of writes.entries()) {
				const created = await write.send();
				done++;
				if (!items[i].line.projectId) toInbox = true;
				if (isQueued(created)) queued = true;
			}
			// Queued: apiWriteQueued has already said it waits for a connection.
			if (!queued) showToast(toInbox ? t('dashboard.quickAdd.addedToInbox') : t('dashboard.quickAdd.added'));
		} catch (e: unknown) {
			for (const write of writes.slice(done)) write.drop();
			text = giveBack(remaining(done), text, '\n');
			showToast(errMessage(e, t('dashboard.quickAdd.failed')), 'error');
		} finally {
			adding = false;
			if (done) onadded?.();
			area?.focus();
		}
	}

	/** The whole text, line breaks included, as one idea (under the chosen project, else in the Inbox). */
	async function addIdea() {
		const value = text.trim();
		if (!value || adding) return;
		const project = ideaProject;
		adding = true;
		text = '';
		try {
			const created = await apiWriteQueued('POST', '/ideas', {
				text: value,
				...(project ? { projectId: project } : { inbox: true })
			});
			if (!isQueued(created))
				showToast(project ? t('dashboard.quickAdd.ideaAdded') : t('dashboard.quickAdd.addedToInbox'));
			onadded?.();
		} catch (e: unknown) {
			text = giveBack(value, text, '\n');
			showToast(errMessage(e, t('dashboard.quickAdd.ideaFailed')), 'error');
		} finally {
			adding = false;
			area?.focus();
		}
	}
</script>

<Card class="max-w-none h-full">
	<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-3">
		{t('dashboard.quickAdd.title')}
	</h2>
	<p class="text-sm text-gray-500 dark:text-gray-400 -mt-2 mb-3">
		{t('dashboard.quickAdd.hint')}
	</p>
	<div class="flex flex-col gap-2">
		<div class="relative">
			<Textarea
				bind:value={text}
				bind:elementRef={area}
				{...suggest?.aria()}
				onkeydown={onKeydown}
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
			<QuickAddSuggestions
				bind:this={suggest}
				bind:text
				el={area}
				{labels}
				projects={writable}
				id="quick-add"
			/>
		</div>
		{#if parsedLines.some(hasTokens)}
			<div class="text-xs" aria-live="polite">
				<p class="m-0 mb-1 text-gray-500 dark:text-gray-400">{t('dashboard.quickAdd.previewTitle')}</p>
				<ul class="list-none p-0 m-0 flex flex-col gap-1">
					{#each parsedLines as line, i (i)}
						{#if hasTokens(line)}
							<li class="flex flex-wrap gap-x-3 gap-y-0.5 text-gray-600 dark:text-gray-300">
								<span class="font-medium text-gray-900 dark:text-white">{line.title}</span>
								{#if line.dueDate}<span>{formatTaskDate(line.dueDate, line.dueHasTime)}</span>{/if}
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
			</div>
		{/if}
		<div class="flex gap-2 flex-wrap">
			<Button
				type="button"
				onclick={addSingleTask}
				disabled={adding || !parsedLines.length}
				title={t('dashboard.quickAdd.shortcut')}
			>
				{adding
					? t('dashboard.quickAdd.adding')
					: multiline
						? t('dashboard.quickAdd.addSingleTask')
						: t('dashboard.quickAdd.addTask')}
			</Button>
			{#if multiline}
				<Button type="button" color="light" onclick={addTasks} disabled={adding}>
					{t('dashboard.quickAdd.addTasks')}
				</Button>
			{/if}
			<Button type="button" color="light" onclick={addIdea} disabled={adding || !text.trim()}>
				{t('dashboard.quickAdd.addIdea')}
			</Button>
		</div>
		<details class="text-xs text-gray-500 dark:text-gray-400">
			<summary class="cursor-pointer">{t('dashboard.quickAdd.syntaxTitle')}</summary>
			<p class="whitespace-pre-line mt-1 mb-0">{t('dashboard.quickAdd.syntax')}</p>
		</details>
	</div>
</Card>
