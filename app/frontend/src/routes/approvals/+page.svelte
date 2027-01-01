<script lang="ts">
	import { Alert, Button, Card, Input, Label } from 'flowbite-svelte';
	import { onMount } from 'svelte';
	import { apiGetAuth, apiPostAuth } from '#lib/api.js';
	import { refreshPendingApprovals } from '#lib/approvals.svelte.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { formatDateText } from '#lib/dates.js';
	import { errMessage } from '#lib/errors.js';
	import { fmt, t } from '#lib/i18n/index.js';
	import { localizeServerMessage } from '#lib/i18n/server-messages.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { Proposal, ProposalPlace, ProposalStatus } from '#lib/types-misc.js';

	let pending = $state<Proposal[]>([]);
	let decided = $state<Proposal[]>([]);
	let loaded = $state(false);
	let error = $state('');
	let busy = $state<number | null>(null);
	/** A reason typed for rejecting, by proposal. */
	let reasons = $state<Record<number, string>>({});

	const STATUS_TONES: Record<ProposalStatus, string> = {
		pending: 'tone-yellow',
		running: 'tone-blue',
		done: 'tone-green',
		failed: 'tone-red',
		rejected: 'tone-gray',
		expired: 'tone-gray'
	};

	async function load() {
		try {
			[pending, decided] = await Promise.all([
				apiGetAuth<Proposal[]>('/approvals'),
				apiGetAuth<Proposal[]>('/approvals?show=decided')
			]);
			error = '';
		} catch (e) {
			error = errMessage(e, t('approvals.loadFailed'));
		} finally {
			loaded = true;
		}
		void refreshPendingApprovals();
	}
	onMount(load);

	async function answer(p: Proposal, approve: boolean) {
		busy = p.id;
		try {
			const done = await apiPostAuth<Proposal>(
				`/approvals/${p.id}/${approve ? 'approve' : 'reject'}`,
				approve ? {} : { reason: reasons[p.id]?.trim() || undefined }
			);
			if (!approve) showToast(t('approvals.rejected'), 'success');
			else if (done.status === 'done') showToast(t('approvals.approved'), 'success');
			else showToast(t('approvals.failedToast', { message: failure(done) }), 'error');
		} catch (e) {
			showToast(errMessage(e, t('approvals.answerFailed')), 'error');
		} finally {
			busy = null;
			await load();
		}
	}

	const tokenName = (p: Proposal) =>
		p.apiTokenName ? t('approvals.token', { token: p.apiTokenName }) : t('approvals.tokenUnnamed');
	const place = (p: ProposalPlace | null | undefined) => (p ? p.name || '…' : t('approvals.personal'));
	const itemType = (p: Proposal) =>
		t(
			`approvals.type.${p.summary.item?.type === 'project' ? 'project' : p.summary.item?.type === 'idea' ? 'idea' : 'task'}`
		);
	const itemHref = (p: Proposal) => {
		const item = p.summary.item;
		if (!item) return null;
		if (item.type === 'idea') return '/ideas';
		return `/${item.type === 'project' ? 'projects' : 'tasks'}/${item.id}`;
	};
	const failure = (p: Proposal) =>
		p.result?.message ? localizeServerMessage(p.result.message) : t('common.somethingWentWrong');
	const shown = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
	const day = (v: string | null) => (v ? formatDateText(v) : t('approvals.noDate'));
</script>

{#snippet what(p: Proposal)}
	{const s = $derived(p.summary)}
	{const href = $derived(itemHref(p))}
	<p class="text-sm font-medium text-gray-900 dark:text-white m-0 break-words">
		{t(`approvals.kind.${p.kind}`, { count: s.count ?? 0 })}
		{#if s.document}
			· {t('approvals.type.document')}
			{s.document}
		{:else if s.item && p.kind !== 'bulk'}
			· {itemType(p)}
			{#if href}<a {href} class="underline">{s.item.title || '…'}</a>{:else}{s.item.title}{/if}
		{/if}
	</p>
	{#if s.document && s.item}
		<p class="text-xs text-gray-700 dark:text-gray-300 my-1 break-words" data-testid="proposal-document">
			{t('approvals.documentOf', { title: s.item.title || '…' })}
		</p>
	{/if}
	{#if s.person}
		<p class="text-xs tone-red my-1" data-testid="proposal-person">
			{t('approvals.person', {
				person: s.person.name ? `${s.person.name} (${s.person.username})` : s.person.username
			})}
		</p>
	{/if}
	{#if s.below}
		<p class="text-xs text-gray-700 dark:text-gray-300 my-1">{t('approvals.below', { count: s.below })}</p>
	{/if}
	{#if s.to !== undefined}
		<p class="text-xs text-gray-700 dark:text-gray-300 my-1" data-testid="proposal-move">
			{#if s.from !== undefined}
				{t('approvals.fromTo', { from: place(s.from), to: place(s.to) })}
			{:else}
				{t('approvals.to', { to: place(s.to) })}
			{/if}
		</p>
	{/if}
	{#if p.kind === 'comment' && s.text}
		<blockquote
			class="text-sm whitespace-pre-wrap break-words border-l-4 border-gray-300 dark:border-gray-600 pl-3 my-2 text-gray-800 dark:text-gray-200"
		>
			{s.text}
		</blockquote>
	{/if}
	{#if s.audience !== undefined}
		<p class="text-xs my-1 {s.audience ? 'tone-red' : 'text-gray-500 dark:text-gray-400'}">
			{s.audience ? t('approvals.audience', { count: s.audience }) : t('approvals.noAudience')}
		</p>
	{/if}
	{#if s.fields && Object.keys(s.fields).length}
		<ul class="text-xs text-gray-700 dark:text-gray-300 my-1">
			{#each Object.entries(s.fields) as [field, value] (field)}
				<li><code>{field}</code>: {shown(value)}</li>
			{/each}
		</ul>
	{/if}
	{#if s.dates?.length}
		<ul class="text-xs text-gray-700 dark:text-gray-300 my-1">
			{#each s.dates as d (d.id)}
				<li>
					{d.title}: {t('approvals.dates', {
						from: `${day(d.from.start)} – ${day(d.from.due)}`,
						to: `${day(d.to.start)} – ${day(d.to.due)}`
					})}
				</li>
			{/each}
		</ul>
	{:else if s.titles?.length}
		<p class="text-xs text-gray-700 dark:text-gray-300 my-1 break-words">
			{s.titles.join(', ')}{(s.count ?? 0) > s.titles.length ? ', …' : ''}
		</p>
	{/if}
{/snippet}

<div class="max-w-3xl">
	<PageHeader title={t('approvals.title')} subtitle={t('approvals.hint')} />
	{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}

	<Card class="max-w-none mb-6">
		{#if loaded && !pending.length && !error}
			<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('approvals.none')}</p>
		{:else}
			<ul class="list-none p-0 m-0" data-testid="approvals-pending">
				{#each pending as p, i (p.id)}
					<li
						class="py-3 space-y-1 {i < pending.length - 1
							? 'border-b border-gray-100 dark:border-gray-700'
							: ''}"
						data-testid="proposal"
						data-proposal-kind={p.kind}
					>
						{@render what(p)}
						<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
							{t('approvals.asked', {
								token: tokenName(p),
								when: fmt.dateTime(p.createdAt),
								until: fmt.dateTime(p.expiresAt)
							})}
						</p>
						{#if p.changedSince}
							<p class="text-xs tone-red m-0" data-testid="proposal-changed">{t('approvals.changedSince')}</p>
						{/if}
						<div class="flex flex-wrap items-end gap-2 pt-1">
							<div class="grow min-w-48">
								<Label for="reason-{p.id}" class="sr-only">{t('approvals.reason')}</Label>
								<Input
									id="reason-{p.id}"
									size="sm"
									maxlength={500}
									placeholder={t('approvals.reason')}
									bind:value={reasons[p.id]}
								/>
							</div>
							<Button size="sm" disabled={busy !== null || p.changedSince} onclick={() => answer(p, true)}>
								{t('approvals.approve')}
							</Button>
							<Button size="sm" color="alternative" disabled={busy !== null} onclick={() => answer(p, false)}>
								{t('approvals.reject')}
							</Button>
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</Card>

	{#if decided.length}
		<h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-2">{t('approvals.answered')}</h2>
		<Card class="max-w-none">
			<ul class="list-none p-0 m-0" data-testid="approvals-decided">
				{#each decided as p, i (p.id)}
					<li
						class="py-3 {i < decided.length - 1 ? 'border-b border-gray-100 dark:border-gray-700' : ''}"
						data-testid="proposal"
						data-proposal-status={p.status}
					>
						{@render what(p)}
						<p class="text-xs m-0">
							<span class="font-medium {STATUS_TONES[p.status]}">{t(`approvals.status.${p.status}`)}</span>
							<span class="text-gray-500 dark:text-gray-400">
								· {tokenName(p)} · {fmt.dateTime(p.decidedAt ?? p.expiresAt)}
							</span>
						</p>
						{#if p.status === 'failed'}
							<p class="text-xs tone-red m-0">{failure(p)}</p>
						{:else if p.status === 'rejected' && p.reason}
							<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
								{t('approvals.because', { reason: p.reason })}
							</p>
						{/if}
					</li>
				{/each}
			</ul>
		</Card>
	{/if}
</div>
