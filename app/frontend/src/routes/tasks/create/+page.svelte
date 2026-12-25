<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { t } from '#lib/i18n/index.js';
	import { dateTimeToIso, exceedsDeadline, formatTaskDate } from '#lib/dates.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { apiGetAuth } from '#lib/api.js';
	import { apiWriteQueued, isQueued } from '#lib/outbox.svelte.js';
	import { getCurrentUser, userTimeZone } from '#lib/auth.svelte.js';
	import { onMount } from 'svelte';
	import { Alert, Button, Card, Input, Label, Select, Textarea } from 'flowbite-svelte';
	import { showToast } from '#lib/toast.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import type { Project, Task, UserSummary } from '#lib/types.js';
	import { projectDeadline, projectOptions } from '#lib/project-tree.js';

	let title = $state('');
	let description = $state('');
	let projectId = $state<number | undefined>(undefined);
	let dueDate = $state('');
	let dueTime = $state('');
	let priority = $state(0);
	let error = $state('');
	let loading = $state(false);
	let projects = $state<Project[]>([]);
	/** Those a task can be put in; the others count only for the deadline. */
	const writable = $derived(projects.filter((p) => p.access === 'write' || p.access === 'admin'));
	let assigneeId = $state<number | undefined>(undefined);
	let assignable = $state<UserSummary[]>([]);
	let me = $state<UserSummary | null>(null);

	// Members of the teams I manage; empty (so no picker) for everyone else. In a project only those
	// who can already see it: assigning someone never opens a project to them.
	$effect(() => {
		const self = me;
		const pid = projectId;
		if (!self) return;
		let stale = false;
		void (async () => {
			let members: UserSummary[] = [];
			try {
				members = await apiGetAuth<UserSummary[]>(`/teams/assignable-users${pid ? `?nodeId=${pid}` : ''}`);
			} catch {
				// no picker: the task is assigned to its creator
			}
			if (stale) return;
			assignable = members.length ? [self, ...members.filter((m) => m.id !== self.id)] : [];
			if (!assignable.some((u) => u.id === assigneeId)) assigneeId = self.id;
		})();
		return () => {
			stale = true;
		};
	});

	onMount(async () => {
		const user = await getCurrentUser();
		if (!user) {
			goto('/user/login');
			return;
		}
		assigneeId = user.id;
		me = { id: user.id, username: user.username, name: user.name };
		const pid = page.url.searchParams.get('projectId');
		if (pid) projectId = Number(pid);
		try {
			projects = await apiGetAuth<Project[]>('/projects');
			// Opened from a project the user may only read: a task cannot go there.
			if (projectId && !writable.some((p) => p.id === projectId)) projectId = undefined;
		} catch {
			// the project list is optional; the select just stays empty
		}
	});

	/** The deadline of the chosen project (or one above it): a due date after it is allowed but flagged. */
	const deadline = $derived(projectId ? projectDeadline(projects, projectId, userTimeZone()) : null);
	const afterDeadline = $derived.by(() => {
		const { iso, hasTime } = dateTimeToIso(dueDate, dueTime, userTimeZone());
		return !!(iso && deadline && exceedsDeadline(iso, hasTime, deadline, userTimeZone()));
	});

	/** The due date with its optional time (none: a whole day). */
	function dueFields(): { dueDate?: string; dueHasTime?: boolean } {
		const { iso, hasTime } = dateTimeToIso(dueDate, dueTime, userTimeZone());
		return iso ? { dueDate: iso, dueHasTime: hasTime } : {};
	}

	async function handleCreate(event: Event) {
		event.preventDefault();
		loading = true;
		error = '';
		try {
			const pid = projectId;
			const task = await apiWriteQueued<Task>('POST', '/tasks', {
				title,
				description,
				...(pid ? { project: { id: pid } } : {}),
				...dueFields(),
				priority: Number(priority),
				assigneeId
			});
			// Offline it waits on this device (apiWriteQueued said so): go back to where it will appear.
			if (isQueued(task)) {
				goto(pid ? `/projects/${pid}` : '/tasks');
				return;
			}
			showToast(t('tasks.toast.created'), 'success');
			goto(`/tasks/${task.id}`);
		} catch (e: unknown) {
			error = errMessage(e);
		} finally {
			loading = false;
		}
	}
</script>

<PageHeader
	title={t('tasks.form.createTitle')}
	back={{ href: projectId ? `/projects/${projectId}` : '/tasks', label: t('tasks.detail.back') }}
/>
{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}

<Card class="max-w-xl">
	<form onsubmit={handleCreate} class="flex flex-col gap-4">
		<div>
			<Label for="task-title" class="mb-1">
				{t('common.field.title')} <span class="text-red-700 dark:text-red-400">*</span>
			</Label>
			<Input id="task-title" type="text" bind:value={title} required maxlength={255} />
		</div>
		<div>
			<Label for="task-desc" class="mb-1">{t('common.field.description')}</Label>
			<Textarea id="task-desc" bind:value={description} rows={3} />
		</div>
		<div class="grid grid-cols-2 gap-4">
			<div>
				<Label for="task-due" class="mb-1">{t('tasks.details.dueDate')}</Label>
				<div class="flex gap-2">
					<Input id="task-due" type="date" bind:value={dueDate} />
					<Input
						type="time"
						class="w-32 shrink-0"
						bind:value={dueTime}
						disabled={!dueDate}
						aria-label={t('tasks.details.time')}
						title={dueDate ? t('tasks.details.timeHint') : t('tasks.details.timeNeedsDate')}
					/>
				</div>
				{#if afterDeadline && deadline}
					<p class="text-xs font-medium tone-yellow mt-1 mb-0">
						{t('tasks.details.afterProjectDeadline', {
							date: formatTaskDate(deadline.date, deadline.hasTime)
						})}
					</p>
				{/if}
			</div>
			<div>
				<Label for="task-priority" class="mb-1">{t('common.field.priority')}</Label>
				<Select placeholder="" id="task-priority" bind:value={priority}>
					<option value={0}>{t('tasks.form.priorityUnset')}</option>
					<option value={1}>{t('common.priority.1')}</option><option value={2}>
						{t('common.priority.2')}
					</option><option value={3}>{t('common.priority.3')}</option><option value={4}>
						{t('common.priority.4')}
					</option><option value={5}>{t('common.priority.5')}</option>
				</Select>
			</div>
		</div>
		<div>
			<Label for="task-project" class="mb-1">{t('common.field.project')}</Label>
			<Select placeholder="" id="task-project" bind:value={projectId}>
				<option value={undefined}>{t('tasks.form.noProject')}</option>
				{#each projectOptions(writable) as o (o.id)}<option value={o.id}>{o.label}</option>{/each}
			</Select>
		</div>
		{#if assignable.length > 1}
			<div>
				<Label for="task-assignee" class="mb-1">{t('tasks.form.assignee')}</Label>
				<Select placeholder="" id="task-assignee" bind:value={assigneeId}>
					{#each assignable as u (u.id)}
						<option value={u.id}>{u.name || u.username}</option>
					{/each}
				</Select>
			</div>
		{/if}
		<div class="flex gap-2">
			<Button type="submit" disabled={loading}>
				{loading ? t('tasks.form.creating') : t('tasks.form.createButton')}
			</Button>
			<Button href={projectId ? `/projects/${projectId}` : '/tasks'} color="light">
				{t('common.cancel')}
			</Button>
		</div>
	</form>
</Card>
