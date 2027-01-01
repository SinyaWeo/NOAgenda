<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { userTimeZone } from '#lib/auth.svelte.js';
	import { addDaysKey } from '#lib/calendar.js';
	import { dateTimeToIso } from '#lib/dates.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { Button, Card, Input, Label, Select } from 'flowbite-svelte';
	import ActivityLog from '#lib/components/ActivityLog.svelte';

	const ACTIONS = [
		'task.created',
		'task.updated',
		'task.deleted',
		'task.restored',
		'task.assignee_changed',
		'task.label_changed',
		'task.checklist_changed',
		'task.relation_changed',
		'task.attachment_changed',
		'task.document_changed',
		'task.share_link_created',
		'task.share_link_revoked',
		'project.created',
		'project.updated',
		'project.deleted',
		'project.restored',
		'project.owner_changed',
		'project.share_changed',
		'project.relation_changed',
		'project.document_changed',
		'project.share_link_created',
		'project.share_link_revoked',
		'idea.created',
		'idea.updated',
		'idea.deleted',
		'idea.restored',
		'idea.document_changed',
		'comment.created',
		'comment.updated',
		'comment.deleted'
	];

	let actor = $state('');
	let projectId = $state('');
	let action = $state('');
	let from = $state('');
	let to = $state('');
	/** The filters that are applied (the inputs only take effect on "Apply"). */
	let applied = $state('');

	const startOfDay = (day: string) => new Date(dateTimeToIso(day, '00:00', userTimeZone()).iso!);
	const projectInvalid = $derived(!!projectId.trim() && !/^\d+$/.test(projectId.trim()));

	function apply(e?: Event) {
		e?.preventDefault();
		if (projectInvalid) return;
		const q = new URLSearchParams();
		if (actor.trim()) q.set('actor', actor.trim());
		if (projectId.trim()) q.set('projectId', projectId.trim());
		if (action) q.set('action', action);
		// Days as the times in the list are shown: in the zone of the user's profile.
		if (from) q.set('from', startOfDay(from).toISOString());
		if (to) q.set('to', new Date(startOfDay(addDaysKey(to, 1)).getTime() - 1).toISOString());
		applied = q.toString();
	}

	function reset() {
		actor = projectId = action = from = to = '';
		applied = '';
	}
</script>

<div class="max-w-4xl">
	<PageHeader
		title={t('activity.admin.title')}
		back={{ href: '/admin', label: t('admin.back') }}
		subtitle={t('activity.admin.hint')}
	/>

	<Card class="max-w-none mb-4">
		<form onsubmit={apply} class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
			<div>
				<Label for="aud-actor" class="mb-1">{t('activity.admin.filterActor')}</Label>
				<Input id="aud-actor" type="text" maxlength={255} bind:value={actor} />
			</div>
			<div>
				<Label for="aud-project" class="mb-1">{t('activity.admin.filterProject')}</Label>
				<Input
					id="aud-project"
					type="text"
					inputmode="numeric"
					bind:value={projectId}
					aria-invalid={projectInvalid}
					aria-describedby={projectInvalid ? 'aud-project-error' : undefined}
				/>
				{#if projectInvalid}
					<p id="aud-project-error" class="text-xs text-red-700 dark:text-red-400 mt-1 mb-0">
						{t('activity.admin.projectInvalid')}
					</p>
				{/if}
			</div>
			<div>
				<Label for="aud-action" class="mb-1">{t('activity.admin.filterAction')}</Label>
				<Select id="aud-action" placeholder="" bind:value={action}>
					<option value="">{t('activity.admin.anyAction')}</option>
					{#each ACTIONS as a (a)}
						<option value={a}>{t(`activity.admin.action.${a}` as MessageKey)}</option>
					{/each}
				</Select>
			</div>
			<div>
				<Label for="aud-from" class="mb-1">{t('activity.admin.filterFrom')}</Label>
				<Input id="aud-from" type="date" bind:value={from} />
			</div>
			<div>
				<Label for="aud-to" class="mb-1">{t('activity.admin.filterTo')}</Label>
				<Input id="aud-to" type="date" bind:value={to} />
			</div>
			<div class="flex gap-2">
				<Button type="submit" size="sm">{t('activity.admin.apply')}</Button>
				<Button type="button" size="sm" color="light" onclick={reset}>{t('activity.admin.reset')}</Button>
			</div>
		</form>
	</Card>

	<Card class="max-w-none">
		<ActivityLog endpoint="/admin/activity{applied ? `?${applied}` : ''}" showProject />
	</Card>
</div>
