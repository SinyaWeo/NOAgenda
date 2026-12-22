<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { t } from '#lib/i18n/index.js';
	import { Card } from 'flowbite-svelte';
	import ActivityLog from '#lib/components/ActivityLog.svelte';
	import TokenUndoDialog from '#lib/components/TokenUndoDialog.svelte';
	import { authSession } from '#lib/auth.svelte.js';
	import type { ActivityEntry } from '#lib/types.js';

	/** The API token whose changes are being undone; reached from here also after the token was deleted. */
	let undoing = $state<{ id: number; name: string | null } | null>(null);
	let version = $state(0);

	/** Only the user's own agents: a change made with someone else's token is theirs to undo. */
	const canUndo = (e: ActivityEntry) => e.actor.apiTokenId != null && e.actor.id === authSession.user?.id;
</script>

<svelte:head>
	<title>{t('activity.mine.title')}</title>
</svelte:head>

<div class="max-w-3xl">
	<PageHeader title={t('activity.mine.title')} subtitle={t('activity.mine.hint')} />
	<Card class="max-w-none">
		<ActivityLog
			endpoint="/activity?scope=mine"
			showProject
			{version}
			{canUndo}
			onundo={(e) => (undoing = { id: e.actor.apiTokenId ?? 0, name: e.actor.apiToken ?? null })}
		/>
	</Card>
</div>

{#if undoing}
	<TokenUndoDialog token={undoing} onclose={() => (undoing = null)} ondone={() => version++} />
{/if}
