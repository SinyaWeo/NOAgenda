<script lang="ts">
	import { onMount } from 'svelte';
	import { Alert, Button, Checkbox, Helper, Input, Label } from 'flowbite-svelte';
	import Modal from '#lib/components/Modal.svelte';
	import { apiDeleteAuth, apiGetAuth, apiPostAuth } from '#lib/api.js';
	import { demoMode, singleUserMode } from '#lib/appConfig.svelte.js';
	import { userTimeZone } from '#lib/auth.svelte.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { fmt, t } from '#lib/i18n/index.js';
	import ShownOnce from '#lib/components/ShownOnce.svelte';
	import { onceShown } from '#lib/once-shown.svelte.js';
	import { expiryFromDay, expiryRange, shareUrl } from '#lib/share-links.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { ShareLinkInfo, ShareLinksOfNode } from '#lib/types-misc.js';

	interface Props {
		/** The project or task to share. Render the dialog only while it should be open. */
		source: { id: number; type: 'project' | 'task' };
		onclose: () => void;
		/** False for an archived item: its existing links can still be revoked, but no new one is made. */
		canCreate?: boolean;
	}
	let { source, onclose, canCreate = true }: Props = $props();

	let info = $state<ShareLinksOfNode | null>(null);
	let loading = $state(true);
	let error = $state('');
	let expiryDay = $state('');
	let includesDocuments = $state(false);
	/** New links, shown once. */
	const created = onceShown();
	let busy = $state(false);

	const item = $derived(t(source.type === 'project' ? 'share.item.project' : 'share.item.task'));
	const expiry = $derived(expiryRange(userTimeZone()));

	async function load() {
		try {
			info = await apiGetAuth<ShareLinksOfNode>(`/share-links/node/${source.id}`);
		} catch (e: unknown) {
			// Never in place of a new link that is shown only now.
			if (info) showToast(errMessage(e), 'error');
			else error = errMessage(e);
		} finally {
			loading = false;
		}
	}

	onMount(load);

	async function close() {
		if (busy) return;
		const question = created.question();
		if (question && !(await confirmDialog(question, { confirmLabel: t('common.close') }))) return;
		onclose();
	}

	async function create(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		let expiresAt: string | undefined;
		try {
			expiresAt = expiryFromDay(expiryDay, userTimeZone());
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
			return;
		}
		const warning = t(singleUserMode.current ? 'share.confirm.singleUser' : 'share.confirm.multiUser', {
			item
		});
		const ok = await confirmDialog(
			includesDocuments ? `${warning}\n\n${t('share.confirm.documents')}` : warning,
			{ confirmLabel: t('share.confirm.accept') }
		);
		if (!ok) return;
		busy = true;
		try {
			const res = await created.make(() =>
				apiPostAuth<ShareLinkInfo & { rawToken: string }>('/share-links', {
					nodeId: source.id,
					acknowledged: true,
					...(includesDocuments ? { includesDocuments } : {}),
					...(expiresAt ? { expiresAt } : {})
				})
			);
			created.add({
				id: res.id,
				title: t('share.created'),
				value: shareUrl(res.rawToken, window.location.origin)
			});
			expiryDay = '';
			includesDocuments = false;
			await load();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		} finally {
			busy = false;
		}
	}

	async function revoke(link: ShareLinkInfo) {
		if (!(await confirmDialog(t('share.revokeConfirm'), { confirmLabel: t('share.revoke') }))) return;
		try {
			await apiDeleteAuth(`/share-links/${link.id}`);
			created.remove(link.id);
			showToast(t('share.revoked'));
			await load();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}

	const expired = (link: ShareLinkInfo) => link.expiresAt !== null && new Date(link.expiresAt) <= new Date();
</script>

<Modal
	title={t('share.title')}
	open
	oncancel={(ev: Event) => {
		ev.preventDefault(); // the parent closes it through `onclose`
		void close();
	}}
	size="md"
	outsideclose
>
	{#if error}
		<Alert color="red">{error}</Alert>
	{:else if loading && !info}
		<p class="text-gray-500 dark:text-gray-400 m-0">{t('common.loading')}</p>
	{:else if info && !info.canShare}
		<p class="text-sm text-gray-600 dark:text-gray-300 m-0" data-testid="share-not-owner">
			{t('share.notOwner', { item })}
		</p>
	{:else if info}
		<p class="text-sm text-gray-600 dark:text-gray-300 m-0">{t('share.intro', { item })}</p>

		{#if !info.enabled}
			<Alert color="yellow">{t('share.disabled')}</Alert>
		{/if}

		{#each created.items as item (item.id)}
			<ShownOnce
				title={item.title}
				value={item.value}
				copyLabel={t('share.copy')}
				copiedText={t('share.copied')}
				testid="share-url"
				oncopied={() => created.copied(item.id)}
			/>
		{/each}

		{#if info.enabled}
			{#if demoMode.current}
				<Alert color="yellow">{t('share.demo')}</Alert>
			{:else if canCreate}
				<form onsubmit={create} class="flex flex-wrap gap-3 items-end">
					<div class="basis-full">
						<Checkbox
							bind:checked={includesDocuments}
							aria-describedby="share-documents-hint"
							data-testid="share-documents"
						>
							{t('share.includeDocuments')}
						</Checkbox>
						<Helper id="share-documents-hint" class="text-xs m-0 mt-1">
							{t('share.includeDocumentsHint', { item })}
						</Helper>
					</div>
					<div class="flex-1 min-w-40">
						<Label for="share-expiry" class="mb-1">{t('share.expiry')}</Label>
						<Input id="share-expiry" type="date" min={expiry.min} max={expiry.max} bind:value={expiryDay} />
					</div>
					<Button type="submit" disabled={busy} data-testid="share-create">{t('share.create')}</Button>
				</form>
				<p class="text-xs text-gray-500 dark:text-gray-400 m-0">{t('share.expiryHint')}</p>
			{:else}
				<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('share.archived')}</p>
			{/if}
		{/if}

		{#if info.links.length}
			<ul class="list-none p-0 m-0 border border-gray-100 dark:border-gray-700 rounded-lg">
				{#each info.links as link, i (link.id)}
					<li
						class="flex items-center gap-3 px-3 py-2 {i < info.links.length - 1
							? 'border-b border-gray-100 dark:border-gray-700'
							: ''}"
					>
						<div class="flex-1 min-w-0 text-xs text-gray-500 dark:text-gray-400">
							<p class="m-0 font-mono text-gray-900 dark:text-white">
								{t('share.meta', { prefix: link.tokenPrefix, created: fmt.date(link.createdAt) })}
							</p>
							<p class="m-0">
								{#if link.expiresAt}
									<span class={expired(link) ? 'tone-red' : ''}>
										{expired(link)
											? t('share.expired', { date: fmt.dateTime(link.expiresAt) })
											: t('share.expires', { date: fmt.dateTime(link.expiresAt) })}
									</span>
								{:else}
									{t('share.noExpiry')}
								{/if}
								·
								{link.lastUsedAt
									? t('share.used', { date: fmt.dateTime(link.lastUsedAt) })
									: t('share.neverUsed')}
							</p>
							{#if link.includesDocuments}
								<p class="m-0" data-testid="share-shows-documents">{t('share.showsDocuments')}</p>
							{/if}
							{#if !link.active}
								<p class="m-0 tone-red">{t('share.inactive')}</p>
							{/if}
						</div>
						<Button size="xs" color="red" outline onclick={() => revoke(link)}>{t('share.revoke')}</Button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('share.empty')}</p>
		{/if}
	{/if}
	<div class="flex justify-end">
		<Button color="light" onclick={close}>{t('common.close')}</Button>
	</div>
</Modal>
