<script lang="ts">
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import type { RelationKind, TaskRelation } from '#lib/types.js';
	import { INVERSE_KIND, relationKindKey, type RelationCandidateGroup } from '#lib/types-task.js';
	import { Button, Select } from 'flowbite-svelte';
	import CandidatePicker from './CandidatePicker.svelte';

	let {
		nodeId,
		relations,
		kinds,
		search,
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
		/** What can be linked and matches the text (empty: a few to start with), in groups. */
		search: (query: string) => Promise<RelationCandidateGroup[]>;
		/** How a relation reads from this side ("blocks" / "blocked by"). */
		labelOf: (kind: RelationKind, incoming: boolean) => MessageKey;
		hrefOf: (id: number) => string;
		/** The other end's name when it has none ("Task #12"). */
		fallbackOf: (id: number) => string;
		texts: { title: MessageKey; empty: MessageKey; remove: MessageKey; selectPlaceholder: MessageKey };
		canEdit?: boolean;
		onAdd: (relatedId: number, kind: RelationKind) => Promise<boolean>;
		/** `fromId` is the end the relation is told from: this item, or the other one when only that way has a name. */
		onDelete: (kind: RelationKind, relatedId: number, fromId: number) => void;
	} = $props();

	let newRelatedId = $state<number | null>(null);
	let picker = $state<CandidatePicker>();
	let newKind = $state<RelationKind>('related');

	// Input for one item must not leak into the next one viewed.
	$effect(() => {
		void nodeId;
		picker?.reset();
		newKind = 'related';
	});

	/** A row can point either way; show the other end. */
	const rows = $derived(
		relations.flatMap((rel) => {
			const incoming = rel.node?.id !== nodeId;
			const other = incoming ? rel.node : rel.relatedNode;
			if (!other) return [];
			// The same relation as this item would tell it (none for an incoming `subtask`).
			const kind = incoming ? INVERSE_KIND[rel.kind] : rel.kind;
			return [{ rel, incoming, other, kind }];
		})
	);

	/** Not this item, and not one already related that way, whichever end it was made from. */
	const taken = $derived(new Set([nodeId, ...rows.filter((r) => r.kind === newKind).map((r) => r.other.id)]));
	const canAdd = $derived(newRelatedId !== null && !taken.has(newRelatedId));

	function remove(row: (typeof rows)[number]) {
		if (row.kind) onDelete(row.kind, row.other.id, nodeId);
		else onDelete(row.rel.kind, nodeId, row.other.id);
	}

	async function submit() {
		if (!canAdd || newRelatedId === null) return;
		if (await onAdd(newRelatedId, newKind)) picker?.reset();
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
				{#if canEdit}
					<Button
						size="xs"
						color="light"
						onclick={() => remove(row)}
						aria-label="{t(texts.remove)}: {row.other.title ?? row.other.name ?? fallbackOf(row.other.id)}"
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
		<CandidatePicker
			bind:this={picker}
			bind:selected={newRelatedId}
			label={t(texts.selectPlaceholder)}
			{search}
			exclude={taken}
		/>
		<Select
			placeholder=""
			size="sm"
			bind:value={newKind}
			class="w-auto"
			aria-label={t('tasks.relations.kind')}
		>
			{#each kinds as k (k)}<option value={k}>{t(relationKindKey(k))}</option>{/each}
		</Select>
		<Button size="xs" onclick={submit} disabled={!canAdd}>{t('common.add')}</Button>
	</div>
{/if}
