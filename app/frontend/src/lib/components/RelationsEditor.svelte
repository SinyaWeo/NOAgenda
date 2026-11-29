<script lang="ts">
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import type { RelationKind, TaskRelation } from '#lib/types.js';
	import { relationKindKey, type RelationCandidateGroup } from '#lib/types-task.js';
	import { Button, Select } from 'flowbite-svelte';

	let {
		nodeId,
		relations,
		kinds,
		candidates,
		labelOf,
		hrefOf,
		fallbackOf,
		texts,
		canEdit = true,
		onAdd,
		onDelete
	}: {
		/** The task or project being viewed. */
		nodeId: number;
		relations: TaskRelation[];
		kinds: RelationKind[];
		candidates: RelationCandidateGroup[];
		/** How a relation reads from this side ("blocks" / "blocked by"). */
		labelOf: (kind: RelationKind, incoming: boolean) => MessageKey;
		hrefOf: (id: number) => string;
		/** The other end's name when it has none ("Task #12"). */
		fallbackOf: (id: number) => string;
		texts: { title: MessageKey; empty: MessageKey; remove: MessageKey; selectPlaceholder: MessageKey };
		canEdit?: boolean;
		onAdd: (relatedId: number, kind: RelationKind) => Promise<boolean>;
		onDelete: (kind: RelationKind, relatedId: number) => void;
	} = $props();

	let newRelatedId = $state<number | ''>('');
	let newKind = $state<RelationKind>('related');

	// Input for one item must not leak into the next one viewed.
	$effect(() => {
		void nodeId;
		newRelatedId = '';
		newKind = 'related';
	});

	/** A row can point either way; show the other end. */
	const rows = $derived(
		relations.flatMap((rel) => {
			const incoming = rel.node?.id !== nodeId;
			const other = incoming ? rel.node : rel.relatedNode;
			if (!other) return [];
			return [{ rel, incoming, other }];
		})
	);

	/** Not this item, and not one it already points to with the chosen kind. */
	const groups = $derived.by(() => {
		const linked = new Set(rows.filter((r) => !r.incoming && r.rel.kind === newKind).map((r) => r.other.id));
		return candidates
			.map((g) => ({ ...g, options: g.options.filter((o) => o.id !== nodeId && !linked.has(o.id)) }))
			.filter((g) => g.options.length);
	});
	const canAdd = $derived(
		newRelatedId !== '' && groups.some((g) => g.options.some((o) => o.id === newRelatedId))
	);

	async function submit() {
		if (!canAdd || newRelatedId === '') return;
		if (await onAdd(newRelatedId, newKind)) newRelatedId = '';
	}
</script>

<h2 class="block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">
	{t(texts.title)}
</h2>
{#if rows.length}
	<div class="mb-2">
		{#each rows as row, i (row.rel.id)}
			<div
				class="flex items-center gap-3 py-2 {i < rows.length - 1
					? 'border-b border-gray-100 dark:border-gray-700'
					: ''}"
			>
				<span class="text-xs font-medium text-gray-500 dark:text-gray-400 shrink-0">
					{t(labelOf(row.rel.kind, row.incoming))}
				</span>
				<a
					href={hrefOf(row.other.id)}
					class="flex-1 text-sm font-medium text-gray-800 dark:text-gray-200 hover:underline"
				>
					{row.other.title ?? row.other.name ?? fallbackOf(row.other.id)}
				</a>
				{#if canEdit && !row.incoming}
					<Button
						size="xs"
						color="light"
						onclick={() => onDelete(row.rel.kind, row.other.id)}
						aria-label={t(texts.remove)}
					>
						✕
					</Button>
				{/if}
			</div>
		{/each}
	</div>
{:else}
	<p class="text-sm text-gray-500 dark:text-gray-400 mb-2">{t(texts.empty)}</p>
{/if}
{#if canEdit}
	<div class="flex items-center gap-2 flex-wrap">
		<Select
			size="sm"
			bind:value={newRelatedId}
			placeholder={t(texts.selectPlaceholder)}
			aria-label={t(texts.selectPlaceholder)}
			class="flex-1 min-w-48"
		>
			{#each groups as group (group.key)}
				{#if group.label != null}
					<optgroup label={group.label}>
						{#each group.options as o (o.id)}<option value={o.id}>{o.label}</option>{/each}
					</optgroup>
				{:else}
					{#each group.options as o (o.id)}<option value={o.id}>{o.label}</option>{/each}
				{/if}
			{/each}
		</Select>
		<Select placeholder="" size="sm" bind:value={newKind} class="w-auto">
			{#each kinds as k (k)}<option value={k}>{t(relationKindKey(k))}</option>{/each}
		</Select>
		<Button size="xs" onclick={submit} disabled={!canAdd}>{t('common.add')}</Button>
	</div>
{/if}
