<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { apiGetAuth, apiPostAuth, apiDeleteAuth } from '#lib/api.js';
	import { loadOnParamChange } from '#lib/param-loader.svelte.js';
	import { page } from '$app/state';
	import { Alert, Button, Card, Input, Select } from 'flowbite-svelte';
	import UserPicker from '#lib/components/UserPicker.svelte';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { Permission, Project, ProjectMember, Team, UserSummary } from '#lib/types.js';
	import type { ProjectTeamMember } from '#lib/types-misc.js';

	const projectId = () => page.params.id;
	const permName = (p: string | null | undefined) => (p ? t(`common.permission.${p}` as MessageKey) : '—');
	let users = $state<ProjectMember[]>([]);
	let teams = $state<ProjectTeamMember[]>([]);
	let allTeams = $state<Team[]>([]);
	let newUser = $state<UserSummary | null>(null);
	let picker: ReturnType<typeof UserPicker> | undefined = $state();
	let newTeamId = $state('');
	let newPermission = $state<Permission>('read');
	/** The owner (of this project or one above it) may share with anyone; a Manager only with the project's teams. */
	let isOwner = $state(true);

	const memberIds = $derived(users.map((m) => m.user?.id).filter((id): id is number => id != null));

	async function reload() {
		const [u, t] = await Promise.all([
			apiGetAuth<ProjectMember[]>(`/projects/${projectId()}/users`),
			apiGetAuth<ProjectTeamMember[]>(`/projects/${projectId()}/teams`)
		]);
		users = u;
		teams = t;
	}

	async function load(id: string, isStale: () => boolean) {
		const [u, t, at, owner] = await Promise.all([
			apiGetAuth<ProjectMember[]>(`/projects/${id}/users`),
			apiGetAuth<ProjectTeamMember[]>(`/projects/${id}/teams`),
			apiGetAuth<Team[]>('/teams').catch(() => [] as Team[]),
			apiGetAuth<Project>(`/projects/${id}`)
				.then((p) => p.canRemove ?? false)
				.catch(() => true)
		]);
		if (isStale()) return;
		users = u;
		teams = t;
		allTeams = at;
		isOwner = owner;
	}

	const pageLoad = loadOnParamChange(() => page.params.id ?? '', load);

	async function addUser(e: Event) {
		e.preventDefault();
		if (!newUser) return;
		try {
			await apiPostAuth(`/projects/${projectId()}/users`, {
				userId: newUser.id,
				permission: newPermission
			});
			picker?.reset();
			await reload();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}
	const userName = (m: ProjectMember) =>
		m.user?.name || m.user?.username || t('projects.share.userFallback', { id: m.user?.id ?? m.id });
	const teamName = (m: ProjectTeamMember) =>
		m.team?.name ?? t('projects.share.teamFallback', { id: m.team?.id ?? m.id });

	async function removeUser(member: ProjectMember) {
		const ok = await confirmDialog(t('projects.share.confirmRemoveUser', { name: userName(member) }), {
			confirmLabel: t('common.remove')
		});
		if (!ok) return;
		const userId = member.user?.id ?? member.id;
		try {
			await apiDeleteAuth(`/projects/${projectId()}/users/${userId}`);
			await reload();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}
	async function addTeam(e: Event) {
		e.preventDefault();
		try {
			await apiPostAuth(`/projects/${projectId()}/teams`, {
				teamId: Number(newTeamId),
				permission: newPermission
			});
			newTeamId = '';
			await reload();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}
	async function removeTeam(member: ProjectTeamMember) {
		const ok = await confirmDialog(t('projects.share.confirmRemoveTeam', { name: teamName(member) }), {
			confirmLabel: t('common.remove')
		});
		if (!ok) return;
		const teamId = member.team?.id ?? member.id;
		try {
			await apiDeleteAuth(`/projects/${projectId()}/teams/${teamId}`);
			await reload();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}
</script>

<PageHeader
	title={t('projects.share.title')}
	back={{ href: `/projects/${page.params.id}/edit`, label: t('common.back') }}
/>
{#if pageLoad.error}<Alert color="red" class="mb-4">{pageLoad.error}</Alert>{/if}

{#if pageLoad.loading}
	<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
{:else}
	<Card class="mb-4">
		<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-3">
			{t('projects.share.users')}
		</h2>
		<form onsubmit={addUser} class="flex gap-2 mb-4 flex-wrap items-start">
			<UserPicker
				id="project-member-picker"
				label={t('projects.share.addUserLabel')}
				bind:selected={newUser}
				excludeIds={memberIds}
				bind:this={picker}
			/>
			<Select
				placeholder=""
				bind:value={newPermission}
				class="w-auto self-start mt-6"
				aria-label={t('projects.share.permission')}
			>
				<option value="read">{t('common.permission.read')}</option><option value="write">
					{t('common.permission.write')}
				</option><option value="admin">{t('common.permission.admin')}</option>
			</Select>
			<Button type="submit" disabled={!newUser} class="self-start mt-6">
				{t('projects.share.addUser')}
			</Button>
		</form>
		{#if !isOwner}
			<p class="text-xs text-gray-500 dark:text-gray-400 -mt-2 mb-4">{t('projects.share.teamMembersOnly')}</p>
		{/if}
		{#if users.length}
			{#each users as u, i (u.id)}
				<div
					class="flex items-center gap-3 py-2 {i < users.length - 1
						? 'border-b border-gray-100 dark:border-gray-700'
						: ''}"
				>
					<span class="flex-1 font-medium text-gray-900 dark:text-white">
						{userName(u)}
					</span>
					<span class="text-xs text-gray-500 dark:text-gray-400">{permName(u.permission)}</span>
					<Button size="sm" color="red" outline onclick={() => removeUser(u)}>
						{t('common.remove')}
					</Button>
				</div>
			{/each}
		{:else}<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('projects.share.noUsers')}</p>{/if}
	</Card>

	<Card>
		<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-3">
			{t('projects.share.teams')}
		</h2>
		<form onsubmit={addTeam} class="flex gap-2 mb-4 flex-wrap">
			{#if allTeams.length}
				<Select
					placeholder=""
					aria-label={t('projects.share.team')}
					bind:value={newTeamId}
					required
					class="flex-1 min-w-36"
				>
					<option value="">{t('projects.share.selectTeam')}</option>
					{#each allTeams as t (t.id)}<option value={String(t.id)}>{t.name}</option>{/each}
				</Select>
			{:else}
				<Input
					type="number"
					bind:value={newTeamId}
					placeholder={t('projects.share.teamId')}
					aria-label={t('projects.share.teamId')}
					required
					min="1"
					class="w-28"
				/>
			{/if}
			<Select
				placeholder=""
				bind:value={newPermission}
				class="w-auto"
				aria-label={t('projects.share.permission')}
			>
				<option value="read">{t('common.permission.read')}</option><option value="write">
					{t('common.permission.write')}
				</option><option value="admin">{t('common.permission.admin')}</option>
			</Select>
			<Button type="submit">{t('projects.share.addTeam')}</Button>
		</form>
		{#if teams.length}
			{#each teams as tm, i (tm.id)}
				<div
					class="flex items-center gap-3 py-2 {i < teams.length - 1
						? 'border-b border-gray-100 dark:border-gray-700'
						: ''}"
				>
					<span class="flex-1 font-medium text-gray-900 dark:text-white">
						{teamName(tm)}
					</span>
					<span class="text-xs text-gray-500 dark:text-gray-400">{permName(tm.permission)}</span>
					<Button size="sm" color="red" outline onclick={() => removeTeam(tm)}>
						{t('common.remove')}
					</Button>
				</div>
			{/each}
		{:else}<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('projects.share.noTeams')}</p>{/if}
	</Card>
{/if}
