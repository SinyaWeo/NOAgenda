<script lang="ts">
	import { demoMode, singleUserMode, ssoProviders } from '#lib/appConfig.svelte.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import DeleteUserDialog from '#lib/components/DeleteUserDialog.svelte';
	import AddUserDialog from '#lib/components/AddUserDialog.svelte';
	import UserProjectsDialog from '#lib/components/UserProjectsDialog.svelte';
	import UserIdentitiesDialog from '#lib/components/sso/UserIdentitiesDialog.svelte';
	import { errMessage } from '#lib/errors.js';
	import { onMount, tick } from 'svelte';
	import { findUsers, invitePending } from '#lib/admin-users.js';
	import { LIST_START } from '#lib/partial-list.js';
	import ShowMore from '#lib/components/ShowMore.svelte';
	import { t, fmt, type MessageKey } from '#lib/i18n/index.js';
	import { apiGetAuth, apiPatchAuth, apiPostAuth } from '#lib/api.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { authSession } from '#lib/auth.svelte.js';
	import {
		Alert,
		Button,
		Input,
		Select,
		Table,
		TableBody,
		TableBodyCell,
		TableBodyRow,
		TableHead,
		TableHeadCell
	} from 'flowbite-svelte';
	import {
		EnvelopeSolid,
		FingerprintOutline,
		FolderOpenSolid,
		LockSolid,
		LockOpenSolid,
		ShieldSolid,
		TrashBinSolid,
		UserAddSolid
	} from 'flowbite-svelte-icons';
	import type { InviteResult, User } from '#lib/types.js';

	const currentUser = $derived(authSession.user);
	let users = $state<User[]>([]);
	let error = $state('');
	/** An activation link the clipboard did not take, to be copied by hand. */
	let inviteLink = $state('');
	let search = $state('');
	let limit = $state(LIST_START);
	const found = $derived(findUsers(users, search));
	let saving = $state<number | null>(null);
	/** The user the delete dialog is open for. */
	let deleting = $state<User | null>(null);
	/** The user whose projects dialog is open. */
	let showingProjects = $state<User | null>(null);
	let adding = $state(false);
	/** The user whose linked sign-in accounts (single sign-on) are shown. */
	let showingIdentities = $state<User | null>(null);

	onMount(async () => {
		await loadUsers();
	});

	async function loadUsers() {
		try {
			const list = await apiGetAuth<User[]>('/admin/users');
			users = list;
		} catch (_) {
			error = t('admin.users.loadFailed');
		}
	}

	async function changeRole(user: User, select: HTMLSelectElement) {
		const newRole = select.value;
		const question = newRole === 'admin' ? 'admin.users.makeAdmin' : 'admin.users.makeUser';
		// One arrow key in the list is enough to change it, so ask who gets what.
		if (
			!(await confirmDialog(t(question, { username: user.username }), {
				confirmLabel: t('admin.users.changeRole')
			}))
		) {
			select.value = user.role;
			return;
		}
		saving = user.id;
		try {
			const updated = await apiPatchAuth<User>(`/admin/users/${user.id}/role`, { role: newRole });
			users = users.map((u) => (u.id === updated.id ? updated : u));
		} catch (e: unknown) {
			select.value = user.role; // the change did not happen: show the role the user really has
			failed('admin.users.roleFailed', user, e);
		} finally {
			saving = null;
		}
	}

	async function toggleLock(user: User) {
		const locked = !user.isLocked;
		if (
			locked &&
			!(await confirmDialog(t('admin.users.lockConfirm', { username: user.username }), {
				confirmLabel: t('admin.users.lock')
			}))
		)
			return;
		saving = user.id;
		try {
			const updated = await apiPatchAuth<User>(`/admin/users/${user.id}/lock`, { locked });
			users = users.map((u) => (u.id === updated.id ? updated : u));
			showToast(t(locked ? 'admin.users.locked' : 'admin.users.unlocked', { username: user.username }));
		} catch (e: unknown) {
			failed('admin.users.lockFailed', user, e);
		} finally {
			saving = null;
		}
	}

	/** Said in a toast: the row it is about may be far down the page. */
	function failed(message: MessageKey, user: User, e: unknown) {
		const reason = errMessage(e, t('admin.users.unknownError'));
		showToast(t(message, { username: user.username, reason }), 'error');
	}

	function userCreated(user: User, result: InviteResult) {
		users = [...users, user];
		if (result.inviteDelivered)
			showToast(t('admin.users.invited', { username: user.username, email: user.email }));
	}

	async function resendInvite(user: User) {
		saving = user.id;
		inviteLink = '';
		try {
			const res = await apiPostAuth<InviteResult>(`/admin/users/${user.id}/invite`, {});
			users = users.map((u) => (u.id === user.id ? { ...u, invitedAt: new Date().toISOString() } : u));
			if (!res.inviteLink) {
				showToast(t('admin.users.resent', { email: user.email }));
			} else {
				try {
					await navigator.clipboard.writeText(res.inviteLink);
					showToast(t('admin.users.resentCopied', { username: user.username }));
				} catch {
					inviteLink = t('admin.users.resentLink', { username: user.username, link: res.inviteLink });
					await tick();
					document.getElementById('invite-link')?.scrollIntoView({ block: 'center' });
				}
			}
		} catch (e: unknown) {
			failed('admin.users.resendFailed', user, e);
		} finally {
			saving = null;
		}
	}

	/** Lost phone and recovery codes: switch the user's 2FA off so they can sign in with the password. */
	async function resetMfa(user: User) {
		if (
			!(await confirmDialog(t('admin.users.mfaResetConfirm', { username: user.username }), {
				confirmLabel: t('admin.users.mfaResetTip')
			}))
		)
			return;
		saving = user.id;
		try {
			await apiPostAuth(`/admin/users/${user.id}/mfa/reset`, {});
			users = users.map((u) => (u.id === user.id ? { ...u, totpEnabledAt: null } : u));
			showToast(t('admin.users.mfaReset', { username: user.username }));
		} catch (e: unknown) {
			failed('admin.users.mfaResetFailed', user, e);
		} finally {
			saving = null;
		}
	}

	function userDeleted(user: User) {
		deleting = null;
		users = users.filter((u) => u.id !== user.id);
		showToast(t('admin.users.deleted', { username: user.username }));
	}

	const roleOptions = $derived([
		{ value: 'user', name: t('admin.users.role.user') },
		{ value: 'admin', name: t('admin.users.role.admin') }
	]);
</script>

<div class="max-w-6xl mx-auto">
	<PageHeader title={t('admin.users.title')} back={{ href: '/admin', label: t('admin.back') }}>
		{#snippet actions()}
			{#if !singleUserMode.current}
				<Button size="sm" data-testid="add-user" onclick={() => (adding = true)}>
					<UserAddSolid class="w-4 h-4 mr-1" />{t('admin.users.add.button')}
				</Button>
			{/if}
		{/snippet}
	</PageHeader>

	{#if error}
		<Alert color="red" class="mb-4">{error}</Alert>
	{/if}
	{#if inviteLink}
		<Alert color="yellow" class="mb-4" id="invite-link"><span class="break-all">{inviteLink}</span></Alert>
	{/if}

	<div class="mb-4 max-w-sm">
		<Input
			type="search"
			size="sm"
			bind:value={search}
			aria-label={t('admin.users.search')}
			placeholder={t('admin.users.search')}
		/>
	</div>

	<Table striped>
		<TableHead>
			<TableHeadCell>{t('common.field.username')}</TableHeadCell>
			<TableHeadCell>{t('common.field.email')}</TableHeadCell>
			<TableHeadCell>{t('admin.users.col.role')}</TableHeadCell>
			<TableHeadCell>{t('admin.users.col.joined')}</TableHeadCell>
			<TableHeadCell><span class="sr-only">{t('admin.users.col.actions')}</span></TableHeadCell>
		</TableHead>
		<TableBody>
			{#each found.slice(0, limit) as u (u.id)}
				<TableBodyRow>
					<TableBodyCell>
						<span class="font-medium">{u.username}</span>
						{#if u.name}<span class="text-gray-500 dark:text-gray-300 ml-1">({u.name})</span>{/if}
					</TableBodyCell>
					<TableBodyCell>{u.email}</TableBodyCell>
					<TableBodyCell>
						<span class="text-xs font-medium {u.role === 'admin' ? 'tone-red' : 'tone-blue'}">
							{t(`admin.users.badge.${u.role}` as MessageKey)}
						</span>
						{#if u.isLocked}<span class="ml-1 text-xs font-medium tone-yellow">
								{t('admin.users.badge.locked')}
							</span>{/if}
						{#if invitePending(u)}<span class="ml-1 text-xs font-medium tone-yellow">
								{t('admin.users.badge.invited')}
							</span>{/if}
						{#if u.totpEnabledAt}<span class="ml-1 text-xs font-medium tone-green" data-mfa="on">
								{t('admin.users.badge.mfa')}
							</span>{/if}
					</TableBodyCell>
					<TableBodyCell>
						{fmt.date(u.createdAt)}
					</TableBodyCell>
					<TableBodyCell>
						{const isSelf = $derived(currentUser?.id === u.id)}
						<div class="flex flex-wrap items-center gap-2">
							{#if isSelf}
								<span class="text-xs text-gray-500 dark:text-gray-400 w-28">{t('common.you')}</span>
							{:else}
								<Select
									size="sm"
									class="w-28"
									aria-label={t('admin.users.roleOf', { username: u.username ?? '' })}
									items={roleOptions}
									placeholder={t('admin.users.choose')}
									value={u.role}
									disabled={saving === u.id}
									onchange={(e) => changeRole(u, e.target as HTMLSelectElement)}
								/>
							{/if}
							{#if !singleUserMode.current}<Button
									size="xs"
									color="alternative"
									class="p-2"
									title={t('admin.users.projectsTip')}
									aria-label={t('admin.users.projectsTip')}
									onclick={() => (showingProjects = u)}
								>
									<FolderOpenSolid class="w-4 h-4" />
								</Button>{/if}
							{#if invitePending(u) && !singleUserMode.current}<Button
									size="xs"
									color="alternative"
									class="p-2"
									title={t('admin.users.resendTip')}
									aria-label={t('admin.users.resendTip')}
									disabled={saving === u.id}
									onclick={() => resendInvite(u)}
								>
									<EnvelopeSolid class="w-4 h-4" />
								</Button>{/if}
							{#if ssoProviders.current.length && !demoMode.current}<Button
									size="xs"
									color="alternative"
									class="p-2"
									title={t('admin.users.identitiesTip')}
									aria-label={t('admin.users.identitiesTip')}
									onclick={() => (showingIdentities = u)}
								>
									<FingerprintOutline class="w-4 h-4" />
								</Button>{/if}
							{#if u.totpEnabledAt && !isSelf && !demoMode.current}<Button
									size="xs"
									color="alternative"
									class="p-2"
									title={t('admin.users.mfaResetTip')}
									aria-label={t('admin.users.mfaResetTip')}
									disabled={saving === u.id}
									onclick={() => resetMfa(u)}
								>
									<ShieldSolid class="w-4 h-4" />
								</Button>{/if}
							<Button
								size="xs"
								color="alternative"
								class="p-2"
								title={t(u.isLocked ? 'admin.users.unlockTip' : 'admin.users.lockTip')}
								aria-label={t(u.isLocked ? 'admin.users.unlockTip' : 'admin.users.lockTip')}
								disabled={isSelf || saving === u.id}
								onclick={() => toggleLock(u)}
							>
								{#if u.isLocked}<LockOpenSolid class="w-4 h-4" />{:else}<LockSolid class="w-4 h-4" />{/if}
							</Button>
							<Button
								size="xs"
								color="red"
								class="p-2"
								title={t('admin.users.deleteTip')}
								aria-label={t('admin.users.deleteTip')}
								disabled={isSelf || saving === u.id}
								onclick={() => (deleting = u)}
							>
								<TrashBinSolid class="w-4 h-4" />
							</Button>
						</div>
					</TableBodyCell>
				</TableBodyRow>
			{/each}
		</TableBody>
	</Table>
	{#if search && !found.length}
		<p class="text-sm text-gray-500 dark:text-gray-400 mt-4" role="status">{t('admin.users.noMatch')}</p>
	{/if}
	<ShowMore total={found.length} bind:limit />
</div>

<AddUserDialog open={adding} onclose={() => (adding = false)} oncreated={userCreated} />

<UserProjectsDialog
	user={showingProjects}
	{users}
	currentUserId={currentUser?.id}
	onclose={() => (showingProjects = null)}
/>

<UserIdentitiesDialog user={showingIdentities} onclose={() => (showingIdentities = null)} />

<DeleteUserDialog
	user={deleting}
	{users}
	currentUserId={currentUser?.id}
	onclose={() => (deleting = null)}
	ondeleted={userDeleted}
/>
