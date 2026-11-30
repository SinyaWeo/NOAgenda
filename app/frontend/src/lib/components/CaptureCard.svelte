<script lang="ts">
	import { apiPostAuth } from '#lib/api.js';
	import { userTimeZone } from '#lib/auth.svelte.js';
	import { Button, Card, Select, Textarea } from 'flowbite-svelte';
	import QuickAddSuggestions from '#lib/components/QuickAddSuggestions.svelte';
	import { showToast } from '#lib/toast.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import { formatTaskDate } from '#lib/dates.js';
	import { MAX_TASK_TITLE, parseQuickAdd, taskTitles, type QuickAddResult } from '#lib/quick-add.js';
	import { describeRepeat } from '#lib/repeat.js';
	import type { Label, Project, Task } from '#lib/types.js';
	import { labelTitle } from '#lib/labels.js';

	/**
	 * One input for everything: Enter is a new line, the buttons decide what it becomes (one task per line, or
	 * the whole text as one idea). Without a project the result goes to the Inbox. Ctrl/Cmd+Enter adds tasks.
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
	let projectId = $state('');
	let adding = $state(false);
	let area = $state<HTMLTextAreaElement | undefined>();
	let suggest = $state<ReturnType<typeof QuickAddSuggestions> | undefined>();
	const syncSuggest = () => suggest?.sync();

	/** Projects as quick add matches and suggests them. */
	const projectChoices = $derived(projects.map((p) => ({ id: p.id, name: p.name ?? '' })));
	/** Each line as it will be created as a task: "tomorrow !3 #label +Project every week" become fields. */
	const parsedLines = $derived.by(() => {
		const ctx = { now: new Date(), timeZone: userTimeZone(), labels, projects: projectChoices };
		return taskTitles(text).map((line) => parseQuickAdd(line, ctx));
	});
	const hasTokens = (r: QuickAddResult) =>
		!!(r.dueDate || r.priority || r.labelIds.length || r.projectId || r.repeat);
	const labelTitleById = (id: number) => {
		const l = labels.find((x) => x.id === id);
		return l ? labelTitle(l) : '';
	};
	const projectName = (id: number) => projects.find((p) => p.id === id)?.name ?? '';
	const chosenProject = $derived(projectId ? Number(projectId) : null);

	function onKeydown(e: KeyboardEvent) {
		if (suggest?.keydown(e)) return;
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			void addTasks();
		}
	}

	/** One task per line, in order. Lines already added are removed from the box if a later one fails. */
	async function addTasks() {
		const titles = taskTitles(text);
		const lines = parsedLines;
		if (!lines.length || adding) return;
		if (lines.some((l) => l.title.length > MAX_TASK_TITLE)) {
			showToast(t('dashboard.quickAdd.lineTooLong', { max: MAX_TASK_TITLE }), 'error');
			return;
		}
		adding = true;
		let done = 0;
		let toInbox = false;
		try {
			for (const line of lines) {
				const target = line.projectId ?? chosenProject;
				const created = await apiPostAuth<Task>('/tasks', {
					title: line.title,
					...(target ? { project: { id: target } } : { inbox: true }),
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
				if (!target) toInbox = true;
				for (const labelId of line.labelIds) await apiPostAuth(`/tasks/${created.id}/labels`, { labelId });
			}
			text = '';
			showToast(toInbox ? t('dashboard.quickAdd.addedToInbox') : t('dashboard.quickAdd.added'));
		} catch (e: unknown) {
			text = titles.slice(done).join('\n');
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
		adding = true;
		try {
			await apiPostAuth('/ideas', {
				text: value,
				...(chosenProject ? { projectId: chosenProject } : { inbox: true })
			});
			text = '';
			showToast(chosenProject ? t('dashboard.quickAdd.ideaAdded') : t('dashboard.quickAdd.addedToInbox'));
			onadded?.();
		} catch (e: unknown) {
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
				projects={projectChoices}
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
		<Select placeholder="" bind:value={projectId} aria-label={t('common.field.project')} class="w-full">
			<option value="">{t('dashboard.quickAdd.noProject')}</option>
			{#each projects as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}
		</Select>
		<div class="flex gap-2 flex-wrap">
			<Button
				type="button"
				onclick={addTasks}
				disabled={adding || !parsedLines.length}
				title={t('dashboard.quickAdd.shortcut')}
			>
				{adding
					? t('dashboard.quickAdd.adding')
					: t('dashboard.quickAdd.addTasks', { count: Math.max(parsedLines.length, 1) })}
			</Button>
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
