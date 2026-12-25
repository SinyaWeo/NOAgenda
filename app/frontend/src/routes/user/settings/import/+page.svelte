<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { onMount } from 'svelte';
	import { apiError, apiFetchAuth, apiGetAuth } from '#lib/api.js';
	import { Alert, Button, Card, Fileupload, Input, Label, Select } from 'flowbite-svelte';
	import { projectOptions } from '#lib/project-tree.js';
	import { errMessage } from '#lib/errors.js';
	import type { Project } from '#lib/types.js';

	type Source = 'trello' | 'todoist' | 'vikunja' | 'csv';
	type SkipReason =
		| 'archived'
		| 'untitled'
		| 'invalidDate'
		| 'unknownRow'
		| 'attachments'
		| 'shortened'
		| 'overLimit'
		| 'startAfterDue'
		| 'column'
		| 'ambiguousDate'
		| 'newLabels'
		| 'repeat'
		| 'endDate'
		| 'priority'
		| 'secondColumn'
		| 'unknownColumn'
		| 'extraCells'
		| 'done'
		| 'doneLater';
	interface ImportResult {
		id: number;
		name: string;
		projects: number;
		tasks: number;
		/** The importer that read the file (the file's structure wins over the choice). */
		source: Source;
		detected: boolean;
		encoding: 'utf-8' | 'utf-16' | 'windows-1250';
		skipped: Partial<Record<SkipReason, number>>;
	}

	const SKIP_TEXT: Record<SkipReason, MessageKey> = {
		archived: 'settings.import.skipped.archived',
		untitled: 'settings.import.skipped.untitled',
		invalidDate: 'settings.import.skipped.invalidDate',
		unknownRow: 'settings.import.skipped.unknownRow',
		attachments: 'settings.import.skipped.attachments',
		shortened: 'settings.import.skipped.shortened',
		overLimit: 'settings.import.skipped.overLimit',
		startAfterDue: 'settings.import.skipped.startAfterDue',
		column: 'settings.import.skipped.column',
		ambiguousDate: 'settings.import.skipped.ambiguousDate',
		newLabels: 'settings.import.skipped.newLabels',
		repeat: 'settings.import.skipped.repeat',
		endDate: 'settings.import.skipped.endDate',
		priority: 'settings.import.skipped.priority',
		secondColumn: 'settings.import.skipped.secondColumn',
		unknownColumn: 'settings.import.skipped.unknownColumn',
		extraCells: 'settings.import.skipped.extraCells',
		done: 'settings.import.skipped.done',
		doneLater: 'settings.import.skipped.doneLater'
	};

	const SOURCES: { value: Source; label: MessageKey; help: MessageKey; accept: string }[] = [
		{
			value: 'trello',
			label: 'settings.import.source.trello',
			help: 'settings.import.help.trello',
			accept: '.json'
		},
		{
			value: 'todoist',
			label: 'settings.import.source.todoist',
			help: 'settings.import.help.todoist',
			accept: '.csv'
		},
		{
			value: 'vikunja',
			label: 'settings.import.source.vikunja',
			help: 'settings.import.help.vikunja',
			accept: '.json'
		},
		{
			value: 'csv',
			label: 'settings.import.source.csv',
			help: 'settings.import.help.csv',
			accept: '.csv,.tsv,.txt'
		}
	];

	let source = $state<Source>('trello');
	let files = $state<FileList | undefined>();
	/** A file field cannot be emptied by its binding: a new one takes its place after an import. */
	let fileField = $state(0);
	let name = $state('');
	let parentId = $state('');
	let projects = $state<Project[]>([]);
	let busy = $state(false);
	let error = $state('');
	let result = $state<ImportResult | null>(null);

	const current = $derived(SOURCES.find((s) => s.value === source) ?? SOURCES[0]);
	/** What was left out, as [reason, count], in a fixed order. */
	const skippedList = $derived(
		result
			? (Object.keys(SKIP_TEXT) as SkipReason[])
					.map((r) => [r, result?.skipped[r] ?? 0] as const)
					.filter(([, n]) => n > 0)
			: []
	);
	const sourceLabel = (value: Source) => t(SOURCES.find((s) => s.value === value)?.label ?? SOURCES[0].label);

	/** Only projects the user may add to. */
	const targets = $derived(
		projectOptions(projects.filter((p) => p.access === 'write' || p.access === 'admin'))
	);

	onMount(async () => {
		try {
			projects = await apiGetAuth<Project[]>('/projects');
		} catch {
			// Without the list the import still works at the top level.
		}
	});

	async function submit(e: Event) {
		e.preventDefault();
		const file = files?.[0];
		if (!file || busy) return;
		busy = true;
		error = '';
		result = null;
		const fd = new FormData();
		fd.append('file', file);
		if (name.trim()) fd.append('name', name.trim());
		if (parentId) fd.append('parentId', parentId);
		try {
			const res = await apiFetchAuth(`/import/${source}`, { method: 'POST', body: fd });
			if (!res.ok) throw await apiError(res, t('settings.import.failed'));
			result = (await res.json()) as ImportResult;
			name = '';
			files = undefined;
			fileField++;
		} catch (e: unknown) {
			error = errMessage(e, t('settings.import.failed'));
		} finally {
			busy = false;
		}
	}
</script>

<PageHeader title={t('settings.import.title')} back={{ href: '/user/settings', label: t('settings.back') }} />

<div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
	<div class="min-w-0">
		{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}
		{#if result}
			<Alert color="green" class="mb-4">
				<p class="m-0">
					{t('settings.import.done', { name: result.name, count: result.tasks })}
					<a href="/projects/{result.id}" class="font-medium underline">{t('settings.import.open')}</a>
				</p>
				{#if result.detected}
					<p class="mt-2 mb-0 text-sm">
						{t('settings.import.detected', { source: sourceLabel(result.source) })}
					</p>
				{/if}
				{#if result.encoding === 'windows-1250'}
					<p class="mt-2 mb-0 text-sm">{t('settings.import.encoding')}</p>
				{/if}
				{#if skippedList.length}
					<p class="mt-2 mb-1 text-sm font-medium">{t('settings.import.skipped.title')}</p>
					<ul class="m-0 pl-5 text-sm list-disc">
						{#each skippedList as [reason, count] (reason)}
							<li>{t(SKIP_TEXT[reason], { count })}</li>
						{/each}
					</ul>
				{/if}
			</Alert>
		{/if}

		<Card class="max-w-none">
			<form onsubmit={submit} class="flex flex-col gap-4">
				<div>
					<Label for="import-source" class="mb-1">{t('settings.import.source')}</Label>
					<Select placeholder="" id="import-source" bind:value={source}>
						{#each SOURCES as s (s.value)}<option value={s.value}>{t(s.label)}</option>{/each}
					</Select>
					<p class="text-xs text-gray-500 dark:text-gray-400 mt-2 mb-0 whitespace-pre-line">
						{t(current.help)}
					</p>
				</div>
				<div>
					<Label for="import-file" class="mb-1">{t('settings.import.file')}</Label>
					{#key fileField}
						<Fileupload id="import-file" bind:files accept={current.accept} required />
					{/key}
				</div>
				<div>
					<Label for="import-name" class="mb-1">
						{t('settings.import.name')}
						<span class="text-xs text-gray-500 dark:text-gray-400">({t('common.optional')})</span>
					</Label>
					<Input
						id="import-name"
						type="text"
						bind:value={name}
						maxlength={255}
						placeholder={t('settings.import.namePlaceholder')}
					/>
				</div>
				<div>
					<Label for="import-parent" class="mb-1">{t('settings.import.parent')}</Label>
					<Select placeholder="" id="import-parent" bind:value={parentId}>
						<option value="">{t('settings.import.topLevel')}</option>
						{#each targets as p (p.id)}<option value={String(p.id)}>{p.label}</option>{/each}
					</Select>
				</div>
				<p class="text-xs text-gray-500 dark:text-gray-400 m-0">{t('settings.import.notes')}</p>
				<div>
					<Button type="submit" disabled={busy || !files?.length}>
						{busy ? t('settings.import.importing') : t('settings.import.submit')}
					</Button>
				</div>
			</form>
		</Card>
	</div>
</div>
