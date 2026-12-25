<script lang="ts">
	import { Alert, Button } from 'flowbite-svelte';
	import Modal from '#lib/components/Modal.svelte';
	import { apiDeleteAuth, apiGetAuth } from '#lib/api.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { fmt, t } from '#lib/i18n/index.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { User } from '#lib/types.js';
	import type { LinkedIdentity } from '#lib/types-misc.js';

	interface Props {
		/** Whose linked sign-in accounts are shown; the dialog is open while this is set. */
		user: User | null;
		onclose: () => void;
	}

	let { user, onclose }: Props = $props();

	let identities = $state<LinkedIdentity[] | null>(null);
	let error = $state('');
	let busy = $state(false);
	let open = $derived(user !== null);

	$effect(() => {
		const u = user;
		if (!u) return;
		identities = null;
		error = '';
		apiGetAuth<LinkedIdentity[]>(`/admin/sso/users/${u.id}/identities`)
			.then((list) => {
				if (user?.id === u.id) identities = list;
			})
			.catch((e: unknown) => (error = errMessage(e)));
	});

	async function unlink(identity: LinkedIdentity) {
		if (!user) return;
		const args = { provider: identity.providerName, username: user.username };
		if (
			!(await confirmDialog(t('admin.users.identities.confirmUnlink', args), {
				confirmLabel: t('settings.identities.unlink')
			}))
		)
			return;
		busy = true;
		error = '';
		try {
			await apiDeleteAuth(`/admin/sso/identities/${identity.id}`);
			identities = (identities ?? []).filter((i) => i.id !== identity.id);
			showToast(t('admin.users.identities.unlinked', args));
		} catch (e) {
			error = errMessage(e);
		} finally {
			busy = false;
		}
	}
</script>

<Modal
	title={t('admin.users.identities.title', { username: user?.username ?? '' })}
	{open}
	oncancel={(ev: Event) => {
		ev.preventDefault();
		onclose();
	}}
	size="md"
	outsideclose
>
	{#if error}
		<Alert color="red" class="mb-3">{error}</Alert>
	{/if}

	{#if identities === null}
		{#if !error}<p class="text-sm text-gray-500 dark:text-gray-400">{t('common.loading')}</p>{/if}
	{:else if !identities.length}
		<p class="text-sm text-gray-500 dark:text-gray-400">{t('admin.users.identities.none')}</p>
	{:else}
		<ul class="divide-y divide-gray-200 dark:divide-gray-700 m-0 p-0 list-none">
			{#each identities as identity (identity.id)}
				<li class="flex flex-wrap items-center justify-between gap-2 py-2">
					<div class="min-w-0">
						<p class="text-sm font-medium text-gray-900 dark:text-white m-0">
							{identity.providerName || t('settings.identities.unknownProvider')}
						</p>
						<p class="text-xs text-gray-500 dark:text-gray-400 m-0 break-all">
							{#if identity.email}{identity.email} ·
							{/if}{identity.lastLoginAt
								? t('settings.identities.lastUsed', { date: fmt.dateTime(identity.lastLoginAt) })
								: t('settings.identities.linkedOn', { date: fmt.date(identity.createdAt) })}
						</p>
					</div>
					<Button size="xs" color="red" outline disabled={busy} onclick={() => unlink(identity)}>
						{t('settings.identities.unlink')}
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
</Modal>
