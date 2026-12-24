<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import UseTemplateDialog from '#lib/components/UseTemplateDialog.svelte';
	import ProjectDateFields from '#lib/components/ProjectDateFields.svelte';
	import { wholeDayFields } from '#lib/dates.js';
	import { authSession } from '#lib/auth.svelte.js';
	import type { TemplateSummary } from '#lib/types-misc.js';
	import { errMessage } from '#lib/errors.js';
	import { apiGetAuth, apiPostAuth } from '#lib/api.js';
	import { singleUserMode } from '#lib/appConfig.svelte.js';
	import type { Permission, Project, Team } from '#lib/types.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { projectOptions } from '#lib/project-tree.js';
	import { Alert, Button, Card, Input, Label, Select, Textarea } from 'flowbite-svelte';
	import { showToast } from '#lib/toast.svelte.js';
	import { t } from '#lib/i18n/index.js';

	let name = $state('');
	let description = $state('');
	let startDay = $state('');
	let dueDay = $state('');
	let error = $state('');
	let loading = $state(false);
	/** The teams the user belongs to; the new project can be shared with one of them right away. */
	let teams = $state<Team[]>([]);
	let teamId = $state('');
	let teamPermission = $state<Permission>('write');
	/** Projects the new one can go under (the user may write there); `?parentId=` preselects one. */
	let parents = $state<Project[]>([]);
	let parentId = $state(page.url.searchParams.get('parentId') ?? '');
	const parentOptions = $derived(projectOptions(parents));
	/** Under someone else's project it will be theirs, and who sees it follows from that project: no team to choose. */
	const foreignParent = $derived(
		parents.some((p) => String(p.id) === parentId && p.ownerId !== authSession.user?.id)
	);
	/** Project templates (own and built-in) to start from instead of an empty project. */
	let templates = $state<TemplateSummary[]>([]);
	let using = $state<TemplateSummary | null>(null);

	onMount(async () => {
		try {
			templates = (await apiGetAuth<TemplateSummary[]>('/templates')).filter((x) => x.kind === 'project');
		} catch {
			// no templates offered: an empty project can still be created
		}
		try {
			const all = await apiGetAuth<Project[]>('/nodes?type=project');
			parents = all.filter((p) => p.access === 'write' || p.access === 'admin');
		} catch {
			// no parent picker: the project goes at the top level
		}
		if (singleUserMode.current) return;
		try {
			teams = await apiGetAuth<Team[]>('/teams');
			// In just one team, a new top-level project is almost always for it (a subproject inherits its parent's).
			if (teams.length === 1 && !parentId) teamId = String(teams[0].id);
		} catch {
			// no teams: the project is created just for the user
		}
	});

	async function handleSubmit(e: Event) {
		e.preventDefault();
		if (startDay && dueDay && startDay > dueDay) {
			error = t('projects.dates.startAfterDue');
			return;
		}
		loading = true;
		error = '';
		try {
			const project = await apiPostAuth<Project>('/projects', {
				name,
				description,
				...wholeDayFields({ startDate: { day: startDay }, dueDate: { day: dueDay } }),
				...(parentId ? { parentId: Number(parentId) } : {}),
				...(teamId && !singleUserMode.current && !foreignParent
					? { teamId: Number(teamId), teamPermission }
					: {})
			});
			showToast(t('projects.create.created'), 'success');
			goto(`/projects/${project.id}`);
		} catch (err: unknown) {
			error = errMessage(err, t('projects.create.failed'));
		} finally {
			loading = false;
		}
	}
</script>

<PageHeader title={t('projects.create.title')} back={{ href: '/projects', label: t('common.back') }} />

{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}

{#if templates.length}
	<Card class="max-w-xl mb-4">
		<h2 class="text-base font-semibold text-gray-900 dark:text-white m-0">{t('templates.fromTemplate')}</h2>
		<p class="text-sm text-gray-500 dark:text-gray-400 mt-1 mb-3">{t('templates.fromTemplateHint')}</p>
		<div class="flex flex-wrap gap-2">
			{#each templates as tpl (tpl.builtIn ? `b:${tpl.key}` : `m:${tpl.id}`)}
				<Button size="xs" color="light" onclick={() => (using = tpl)}>{tpl.name}</Button>
			{/each}
			<Button size="xs" color="alternative" href="/templates">{t('templates.all')}</Button>
		</div>
	</Card>
{/if}

<Card class="max-w-xl">
	<form onsubmit={handleSubmit} class="flex flex-col gap-4">
		<div>
			<Label for="proj-name" class="mb-1">
				{t('common.field.name')} <span class="text-red-700 dark:text-red-400">*</span>
			</Label>
			<Input id="proj-name" type="text" bind:value={name} required maxlength={255} />
		</div>
		<div>
			<Label for="proj-desc" class="mb-1">{t('common.field.description')}</Label>
			<Textarea id="proj-desc" bind:value={description} rows={4} />
		</div>
		<ProjectDateFields bind:start={startDay} bind:due={dueDay} />
		{#if parentOptions.length}
			<div>
				<Label for="proj-parent" class="mb-1">{t('projects.parent.label')}</Label>
				<Select id="proj-parent" placeholder="" bind:value={parentId}>
					<option value="">{t('projects.parent.none')}</option>
					{#each parentOptions as o (o.id)}
						<option value={String(o.id)}>{o.label}</option>
					{/each}
				</Select>
				{#if parentId}
					<p class="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-0">
						{t('projects.parent.hint')}
						{#if foreignParent}{t('projects.parent.foreignHint')}{/if}
					</p>
				{/if}
			</div>
		{/if}
		{#if !singleUserMode.current && teams.length && !foreignParent}
			<div class="flex flex-col sm:flex-row gap-4">
				<div class="flex-1">
					<Label for="proj-team" class="mb-1">{t('projects.create.team')}</Label>
					<Select id="proj-team" placeholder="" bind:value={teamId}>
						<option value="">{t('projects.create.noTeam')}</option>
						{#each teams as team (team.id)}
							<option value={String(team.id)}>{team.name}</option>
						{/each}
					</Select>
				</div>
				{#if teamId}
					<div>
						<Label for="proj-team-perm" class="mb-1">{t('projects.create.teamPermission')}</Label>
						<Select id="proj-team-perm" placeholder="" bind:value={teamPermission}>
							{#each ['read', 'write', 'admin'] as const as p (p)}
								<option value={p}>{t(`common.permission.${p}`)}</option>
							{/each}
						</Select>
					</div>
				{/if}
			</div>
			<p class="text-xs text-gray-500 dark:text-gray-400 -mt-2 mb-0">{t('projects.create.teamHint')}</p>
		{/if}
		<div class="flex gap-2">
			<Button type="submit" disabled={loading}>
				{loading ? t('projects.create.submitting') : t('projects.create.submit')}
			</Button>
			<Button href="/projects" color="light">{t('common.cancel')}</Button>
		</div>
	</form>
</Card>

<UseTemplateDialog
	template={using}
	parentId={parentId ? Number(parentId) : null}
	onclose={() => (using = null)}
/>
