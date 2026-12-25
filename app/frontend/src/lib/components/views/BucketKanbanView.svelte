<script lang="ts">
	import { giveBack } from '#lib/draft.js';
	import ChecklistCount from '#lib/components/task/ChecklistCount.svelte';
	import ShowMore from '#lib/components/ShowMore.svelte';
	import { COLUMN_START } from '#lib/partial-list.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import type { KanbanBucket, NodeStatus, Task } from '#lib/types.js';
	import { BUCKET_STATUSES, effectiveBucketId, isLastOfStatus } from '#lib/kanban.js';
	import type { BucketMoveHandler } from '#lib/types-views.js';
	import type { Idea } from '#lib/types-misc.js';
	import { Button, Input, Select } from 'flowbite-svelte';
	import Menu from '#lib/components/Menu.svelte';
	import MenuItem from '#lib/components/MenuItem.svelte';
	import { CheckOutline, DotsHorizontalOutline, LightbulbOutline } from 'flowbite-svelte-icons';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { formatTaskDate } from '#lib/dates.js';

	interface Props {
		tasks: Task[];
		/** All tasks of the board when `tasks` are only those a filter lets through: a column's count and limit are about all. */
		allTasks?: Task[];
		buckets: KanbanBucket[];
		/** Left out: cards cannot be moved (a read-only board, e.g. an archived project). */
		onMove?: BucketMoveHandler;
		/** Clear a task's status (dropped on / moved to the "No status" column); omit to make that column read-only. */
		onClearStatus?: (taskId: number) => void | Promise<void>;
		/** Bucket management: omit all of these for a read-only board. */
		onCreate?: (title: string, status: NodeStatus) => boolean | Promise<boolean>;
		onUpdate?: (
			id: number,
			data: { title?: string; limit?: number | null; status?: NodeStatus }
		) => boolean | Promise<boolean>;
		onDelete?: (id: number) => boolean | Promise<boolean>;
		/** Move a bucket one place left (-1) or right (+1). */
		onReorder?: (id: number, direction: -1 | 1) => boolean | Promise<boolean>;
		/** Ideas to show in a first, virtual "Ideas" column (not a bucket); omit to leave the column out. */
		ideas?: Idea[];
		/** Turn one of the viewer's own ideas into a task placed in a bucket (dropped there or picked in its menu). */
		onConvertIdea?: (ideaId: number, bucketId: number) => void | Promise<void>;
	}
	let {
		tasks,
		allTasks = tasks,
		buckets,
		onMove,
		onClearStatus,
		onCreate,
		onUpdate,
		onDelete,
		onReorder,
		ideas,
		onConvertIdea
	}: Props = $props();

	const manage = $derived(!!(onCreate || onUpdate || onDelete || onReorder));

	/** The column a card sits in: a bucket id, or NO_STATUS for the virtual column of tasks without a status. */
	type ColumnId = number | typeof NO_STATUS;
	const NO_STATUS = 'none';

	// Every task shows in a column: the bucket it was placed in, the first one of its status, or "No status".
	const columnOf = $derived(
		new Map<number, ColumnId | null>(
			allTasks.map((t) => [t.id, t.status == null ? NO_STATUS : effectiveBucketId(t, buckets)])
		)
	);
	const totals = $derived.by(() => {
		const out: Record<string, number> = {};
		for (const id of columnOf.values()) if (id != null) out[id] = (out[id] ?? 0) + 1;
		return out;
	});
	const totalOf = (id: ColumnId) => totals[id] ?? 0;
	const noStatusTasks = $derived(tasks.filter((t) => columnOf.get(t.id) === NO_STATUS));
	const statusLabel = (s: NodeStatus) => t(`common.status.${s}` as MessageKey);

	/** How many cards of each column are drawn, where it is more than at the start (see `partial-list.ts`). */
	const limits = $state<Record<string, number>>({});
	const limitOf = (id: ColumnId) => limits[id] ?? COLUMN_START;

	let newTitle = $state('');
	let newStatus = $state<NodeStatus>('open');
	let editingId = $state<number | null>(null);
	let editTitle = $state('');
	/** A number field gives a number, or nothing when it is empty. */
	let editLimit = $state<number | undefined>();
	let editStatus = $state<NodeStatus>('open');
	let busy = $state(false);
	let draggingId = $state<number | null>(null);
	/** An idea being dragged: it can only land in a bucket, which converts it to a task. */
	let draggingIdeaId = $state<number | null>(null);
	const canConvert = (idea: Idea) => idea.isMine && !!onConvertIdea;
	let overBucket = $state<ColumnId | null>(null);

	function onDragStart(e: DragEvent, task: Task) {
		if (!e.dataTransfer) return;
		e.dataTransfer.effectAllowed = 'move';
		e.dataTransfer.setData('text/plain', String(task.id));
		draggingId = task.id;
	}

	function onIdeaDragStart(e: DragEvent, idea: Idea) {
		if (!e.dataTransfer) return;
		e.dataTransfer.effectAllowed = 'move';
		e.dataTransfer.setData('text/plain', idea.text);
		draggingIdeaId = idea.id;
	}

	function onDragEnd() {
		draggingId = null;
		draggingIdeaId = null;
		overBucket = null;
	}

	function onDragOver(e: DragEvent, bucketId: ColumnId) {
		if (draggingIdeaId != null) {
			if (bucketId === NO_STATUS) return;
		} else if (draggingId == null || (bucketId === NO_STATUS && !onClearStatus)) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		overBucket = bucketId;
	}

	function onDrop(e: DragEvent, bucketId: ColumnId) {
		e.preventDefault();
		const task = tasks.find((x) => x.id === draggingId);
		const ideaId = draggingIdeaId;
		onDragEnd();
		if (ideaId != null) {
			if (bucketId !== NO_STATUS) void onConvertIdea?.(ideaId, bucketId);
		} else if (task) moveTo(task.id, bucketId);
	}

	/** Move a card to another column (drag and drop or the card's menu). */
	function moveTo(taskId: number, target: ColumnId) {
		if (columnOf.get(taskId) === target) return;
		if (target === NO_STATUS) void onClearStatus?.(taskId);
		else void onMove?.(taskId, target);
	}

	/** Returns whether it was saved. */
	async function run(fn: () => boolean | Promise<boolean>): Promise<boolean> {
		busy = true;
		try {
			return await fn();
		} finally {
			busy = false;
		}
	}

	async function add(e: Event) {
		e.preventDefault();
		const title = newTitle.trim();
		if (!title || !onCreate || busy) return;
		newTitle = '';
		if (!(await run(() => onCreate(title, newStatus)))) newTitle = giveBack(title, newTitle);
	}

	function startEdit(b: KanbanBucket) {
		editingId = b.id;
		editTitle = b.title;
		editLimit = b.limit ?? undefined;
		editStatus = b.status;
	}

	async function saveEdit(e: Event) {
		e.preventDefault();
		const id = editingId;
		const title = editTitle.trim();
		if (id == null || !title || !onUpdate) return;
		const limit = editLimit ?? null;
		if (limit !== null && (!Number.isInteger(limit) || limit < 0)) return;
		// Refused: the form stays open with what was written.
		if (await run(() => onUpdate(id, { title, limit, status: editStatus }))) editingId = null;
	}

	async function remove(b: KanbanBucket) {
		if (!onDelete || !(await confirmDialog(t('views.kanban.confirmDelete', { title: b.title })))) return;
		await run(() => onDelete(b.id));
	}
</script>

{#snippet card(task: Task)}
	<div
		class={['board-card mb-2', { 'board-card-dragging': draggingId === task.id }]}
		role="listitem"
		draggable={!!onMove}
		ondragstart={onMove ? (e) => onDragStart(e, task) : undefined}
		ondragend={onDragEnd}
	>
		<a href="/tasks/{task.id}" class="font-medium text-sm text-gray-800 dark:text-gray-200 hover:underline">
			{task.title}
		</a>
		<ChecklistCount {task} class="ml-1" />
		{#if task.dueDate}<div class="text-xs text-gray-500 dark:text-gray-400">
				{formatTaskDate(task.dueDate, task.dueHasTime)}
			</div>{/if}
		{#if onMove}
			<div class="flex justify-end -mb-1">
				<Menu
					id="kanban-move-{task.id}"
					label={t('views.kanban.moveTo')}
					buttonClass="p-1 pointer-coarse:p-2 pointer-coarse:-m-1.5 rounded text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
					class="w-48"
				>
					{#snippet button()}<DotsHorizontalOutline class="w-4 h-4" />{/snippet}
					{#if onClearStatus}
						{@render moveItem(task.id, NO_STATUS, t('views.kanban.noStatus'))}
					{/if}
					{#each buckets as b (b.id)}{@render moveItem(task.id, b.id, b.title)}{/each}
				</Menu>
			</div>
		{/if}
	</div>
{/snippet}

<!-- Says that a filter hides some of the column's tasks. -->
{#snippet filtered(shown: number, total: number)}
	{#if shown < total}<span class="font-normal text-xs text-gray-500 dark:text-gray-400">
			{t('views.kanban.filtered', { count: shown })}
		</span>{/if}
{/snippet}

{#snippet more(id: ColumnId, total: number)}
	<ShowMore {total} bind:limit={() => limitOf(id), (n) => (limits[id] = n)} class="my-2" />
{/snippet}

{#snippet ideaCard(idea: Idea)}
	{const movable = $derived(canConvert(idea))}
	<div
		class={['board-card board-card-idea mb-2', { 'board-card-dragging': draggingIdeaId === idea.id }]}
		role="listitem"
		draggable={movable}
		ondragstart={movable ? (e) => onIdeaDragStart(e, idea) : undefined}
		ondragend={onDragEnd}
	>
		<p class="text-sm text-gray-800 dark:text-gray-200 m-0 line-clamp-3 whitespace-pre-wrap break-words">
			{idea.text}
		</p>
		{#if !idea.isMine}
			<div class="text-xs text-gray-500 dark:text-gray-400">
				{t('ideas.sharedBy', { name: idea.owner?.name || idea.owner?.username || '' })}
			</div>
		{/if}
		{#if movable}
			<div class="flex justify-end -mb-1">
				<Menu
					id="kanban-idea-{idea.id}"
					label={t('ideas.inProject.convertInto')}
					buttonClass="p-1 pointer-coarse:p-2 pointer-coarse:-m-1.5 rounded text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
					class="w-56"
				>
					{#snippet button()}<DotsHorizontalOutline class="w-4 h-4" />{/snippet}
					<div class="px-4 py-2 text-xs text-gray-500 dark:text-gray-400" role="presentation">
						{t('ideas.inProject.convertInto')}
					</div>
					{#each buckets as b (b.id)}
						<MenuItem class="text-sm" onclick={() => onConvertIdea?.(idea.id, b.id)}>
							{b.title}
						</MenuItem>
					{/each}
				</Menu>
			</div>
		{/if}
	</div>
{/snippet}

{#snippet moveItem(taskId: number, target: ColumnId, label: string)}
	{const current = $derived(columnOf.get(taskId) === target)}
	<MenuItem
		class="flex items-center gap-2 text-sm {current ? 'font-semibold' : ''}"
		{current}
		onclick={() => moveTo(taskId, target)}
	>
		<CheckOutline class="w-3.5 h-3.5 shrink-0 {current ? '' : 'invisible'}" />{label}
	</MenuItem>
{/snippet}

{#if buckets.length}
	<div class="board-cols">
		{#if ideas}
			<div class="board-col" role="group" aria-label={t('ideas.inProject.title')}>
				<div class="board-col-header">
					<h3
						class="text-sm font-semibold text-gray-700 dark:text-gray-300 m-0 flex-1 flex items-center gap-1"
					>
						<LightbulbOutline class="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
						{t('ideas.inProject.title')}
						<span class="font-normal text-xs text-gray-500 dark:text-gray-400">({ideas.length})</span>
					</h3>
				</div>
				<div class="board-col-body">
					{#if ideas.length}<div class="contents" role="list">
							{#each ideas as idea (idea.id)}{@render ideaCard(idea)}{/each}
						</div>{/if}
					{#if !ideas.length}
						<p class="text-xs text-gray-500 dark:text-gray-400 text-center m-0">
							{t('ideas.inProject.empty')}
						</p>
					{/if}
				</div>
			</div>
		{/if}
		<div
			class={['board-col', { 'board-col-over': overBucket === NO_STATUS }]}
			role="group"
			aria-label={t('views.kanban.noStatus')}
			ondragover={(e) => onDragOver(e, NO_STATUS)}
			ondragleave={(e) => {
				if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) overBucket = null;
			}}
			ondrop={(e) => onDrop(e, NO_STATUS)}
		>
			<div class="board-col-header">
				<h3 class="text-sm font-semibold text-gray-700 dark:text-gray-300 m-0 flex-1">
					{t('views.kanban.noStatus')}
					<span class="font-normal text-xs text-gray-500 dark:text-gray-400">({totalOf(NO_STATUS)})</span>
					{@render filtered(noStatusTasks.length, totalOf(NO_STATUS))}
				</h3>
			</div>
			<div class="board-col-body">
				{#if noStatusTasks.length}<div class="contents" role="list">
						{#each noStatusTasks.slice(0, limitOf(NO_STATUS)) as task (task.id)}{@render card(task)}{/each}
					</div>{/if}
				{@render more(NO_STATUS, noStatusTasks.length)}
				{#if !noStatusTasks.length}
					<p class="text-xs text-gray-500 dark:text-gray-400 text-center m-0">{t('views.column.empty')}</p>
				{/if}
			</div>
		</div>
		{#each buckets as bucket, i (bucket.id)}
			{const bucketTasks = $derived(tasks.filter((t) => columnOf.get(t.id) === bucket.id))}
			{const lastOfStatus = $derived(isLastOfStatus(bucket, buckets))}
			{const overLimit = $derived(bucket.limit != null && totalOf(bucket.id) > bucket.limit)}
			<div
				class={['board-col', { 'board-col-over': overBucket === bucket.id }]}
				role="group"
				aria-label={bucket.title}
				ondragover={(e) => onDragOver(e, bucket.id)}
				ondragleave={(e) => {
					if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) overBucket = null;
				}}
				ondrop={(e) => onDrop(e, bucket.id)}
			>
				<div class="board-col-header flex-wrap gap-y-1">
					{#if editingId === bucket.id}
						<form onsubmit={saveEdit} class="flex flex-col gap-2 w-full">
							<Input
								size="sm"
								bind:value={editTitle}
								maxlength={255}
								required
								aria-label={t('views.kanban.bucketName')}
							/>
							<Input
								size="sm"
								type="number"
								min="0"
								bind:value={editLimit}
								placeholder={t('views.kanban.limitPlaceholder')}
								aria-label={t('views.kanban.limit')}
							/>
							<Select
								size="sm"
								placeholder=""
								bind:value={editStatus}
								disabled={lastOfStatus}
								title={lastOfStatus ? t('views.kanban.lastOfStatus') : undefined}
								aria-label={t('views.kanban.status')}
							>
								{#each BUCKET_STATUSES as s (s)}<option value={s}>{statusLabel(s)}</option>{/each}
							</Select>
							<div class="flex gap-2">
								<Button type="submit" size="xs" disabled={busy}>{t('common.save')}</Button>
								<Button type="button" size="xs" color="light" onclick={() => (editingId = null)}>
									{t('common.cancel')}
								</Button>
							</div>
						</form>
					{:else}
						<!-- Wide enough for a usual name: where the buttons leave less, they go below it. -->
						<h3 class="text-sm font-semibold text-gray-700 dark:text-gray-300 m-0 flex-1 min-w-28">
							{bucket.title}
							<span
								class="font-normal text-xs {overLimit
									? 'text-red-700 dark:text-red-400'
									: 'text-gray-500 dark:text-gray-400'}"
								title={overLimit ? t('views.kanban.overLimit') : undefined}
							>
								({totalOf(bucket.id)}{bucket.limit != null ? ` / ${bucket.limit}` : ''})
							</span>
							{@render filtered(bucketTasks.length, totalOf(bucket.id))}
							<span class="block text-xs font-medium" data-status={bucket.status}>
								{statusLabel(bucket.status)}
							</span>
						</h3>
						{#if manage}
							<div class="flex items-center gap-1 text-xs shrink-0">
								{#if onReorder}
									<button
										type="button"
										class="px-1 text-gray-500 dark:text-gray-400 hover:text-gray-700 disabled:opacity-30"
										disabled={busy || i === 0}
										aria-label={t('views.kanban.moveLeft')}
										onclick={() => run(() => onReorder(bucket.id, -1))}
									>
										←
									</button>
									<button
										type="button"
										class="px-1 text-gray-500 dark:text-gray-400 hover:text-gray-700 disabled:opacity-30"
										disabled={busy || i === buckets.length - 1}
										aria-label={t('views.kanban.moveRight')}
										onclick={() => run(() => onReorder(bucket.id, 1))}
									>
										→
									</button>
								{/if}
								{#if onUpdate}
									<button
										type="button"
										class="px-1 text-primary-700 dark:text-primary-400 hover:underline"
										onclick={() => startEdit(bucket)}
									>
										{t('common.edit')}
									</button>
								{/if}
								{#if onDelete}
									<button
										type="button"
										class="px-1 text-red-700 dark:text-red-400 hover:underline disabled:opacity-30 disabled:no-underline"
										disabled={busy || lastOfStatus}
										title={lastOfStatus ? t('views.kanban.lastOfStatus') : undefined}
										onclick={() => remove(bucket)}
									>
										{t('common.delete')}
									</button>
								{/if}
							</div>
						{/if}
					{/if}
				</div>
				<div class="board-col-body">
					{#if bucketTasks.length}<div class="contents" role="list">
							{#each bucketTasks.slice(0, limitOf(bucket.id)) as task (task.id)}{@render card(task)}{/each}
						</div>{/if}
					{@render more(bucket.id, bucketTasks.length)}
					{#if !bucketTasks.length}
						<p class="text-xs text-gray-500 dark:text-gray-400 text-center m-0">{t('views.column.empty')}</p>
					{/if}
				</div>
			</div>
		{/each}
	</div>
{:else}
	<div class="text-center py-10 text-gray-500 dark:text-gray-400">
		<p>{t('views.kanban.noBuckets')}</p>
	</div>
{/if}

{#if onCreate}
	<form onsubmit={add} class="flex gap-2 mt-4 max-w-xl">
		<Input
			bind:value={newTitle}
			maxlength={255}
			placeholder={t('views.kanban.newBucketPlaceholder')}
			aria-label={t('views.kanban.newBucketPlaceholder')}
			required
		/>
		<Select placeholder="" bind:value={newStatus} class="w-auto" aria-label={t('views.kanban.status')}>
			{#each BUCKET_STATUSES as s (s)}<option value={s}>{statusLabel(s)}</option>{/each}
		</Select>
		<Button type="submit" disabled={busy || !newTitle.trim()}>{t('views.kanban.addBucket')}</Button>
	</form>
{/if}
