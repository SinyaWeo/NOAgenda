<script lang="ts">
	import { Alert, Button, Input, Label, Select } from 'flowbite-svelte';
	import Modal from '#lib/components/Modal.svelte';
	import { apiGetAuth, apiPostAuth } from '#lib/api.js';
	import { userTimeZone } from '#lib/auth.svelte.js';
	import { dayKeyOf } from '#lib/calendar.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import { projectOptions } from '#lib/project-tree.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { Node, Project } from '#lib/types.js';
	import type { TemplateSummary } from '#lib/types-misc.js';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';

	interface Props {
		/** The template to use; the dialog is open while it is set. */
		template: TemplateSummary | null;
		onclose: () => void;
		/** Preselected project to put it under. */
		parentId?: number | null;
	}
	let { template, onclose, parentId = null }: Props = $props();

	// Each template the dialog is opened with starts a fresh form (deriveds can be overwritten by the inputs).
	let name = $derived(template?.name ?? '');
	let parent = $derived(template && parentId ? String(parentId) : '');
	let startDate = $derived(template ? dayKeyOf(new Date(), userTimeZone()) : '');
	let busy = $state(false);
	let error = $state('');
	/** Projects the user may write to (a project template goes under one, a task template into one). */
	let projects = $state<Project[]>([]);
	const parentOptions = $derived(projectOptions(projects));

	onMount(async () => {
		try {
			const all = await apiGetAuth<Project[]>('/nodes?type=project');
			projects = all.filter((p) => p.access === 'write' || p.access === 'admin');
		} catch {
			projects = [];
		}
	});

	function close() {
		if (busy) return;
		error = '';
		onclose();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!template) return;
		busy = true;
		error = '';
		try {
			const path = template.builtIn
				? `/templates/builtin/${template.key}/use`
				: `/templates/${template.id}/use`;
			const created = await apiPostAuth<Node>(path, {
				name: name.trim() || undefined,
				...(parent ? { parentId: Number(parent) } : {}),
				...(template.hasDates && startDate ? { startDate } : {})
			});
			showToast(t('templates.use.created'), 'success');
			busy = false;
			close();
			await goto(created.type === 'project' ? `/projects/${created.id}` : `/tasks/${created.id}`);
		} catch (e: unknown) {
			error = errMessage(e, t('templates.use.failed'));
		} finally {
			busy = false;
		}
	}
</script>

<Modal
	title={template ? t('templates.use.title', { name: template.name }) : ''}
	open={template !== null}
	oncancel={(ev: Event) => {
		ev.preventDefault(); // the parent closes it through `onclose` (and not while saving)
		close();
	}}
	size="md"
	outsideclose
>
	{#if template}
		{#if error}
			<Alert color="red">{error}</Alert>
		{/if}
		<form onsubmit={submit} class="flex flex-col gap-3">
			<div>
				<Label for="use-template-name" class="mb-1">{t('templates.use.name')}</Label>
				<Input id="use-template-name" bind:value={name} required maxlength={255} />
			</div>
			<div>
				<Label for="use-template-parent" class="mb-1">
					{template.kind === 'project' ? t('templates.use.projectParent') : t('templates.use.taskParent')}
				</Label>
				<Select id="use-template-parent" placeholder="" bind:value={parent}>
					<option value="">
						{template.kind === 'project' ? t('templates.use.topLevel') : t('templates.use.personal')}
					</option>
					{#each parentOptions as o (o.id)}
						<option value={String(o.id)}>{o.label}</option>
					{/each}
				</Select>
			</div>
			{#if template.hasDates}
				<div>
					<Label for="use-template-start" class="mb-1">{t('templates.use.startDate')}</Label>
					<Input id="use-template-start" type="date" bind:value={startDate} required />
					<p class="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-0">{t('templates.use.startHint')}</p>
				</div>
			{/if}
			<div class="flex justify-end gap-2 mt-1">
				<Button color="light" type="button" onclick={close} disabled={busy}>{t('common.cancel')}</Button>
				<Button type="submit" disabled={busy} data-testid="use-template-submit">
					{busy ? t('templates.use.submitting') : t('templates.use.submit')}
				</Button>
			</div>
		</form>
	{/if}
</Modal>
