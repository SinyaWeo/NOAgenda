<script lang="ts">
	import { giveBack } from '#lib/draft.js';
	import { t } from '#lib/i18n/index.js';
	import { apiDeleteAuth, apiGetAuth, apiPatchAuth, apiPostAuth, apiPutAuth } from '#lib/api.js';
	import { apiWriteQueued, isQueued } from '#lib/outbox.svelte.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import type { ChecklistItem, ChecklistWriteResult } from '#lib/types.js';
	import InlineText from '#lib/components/InlineText.svelte';
	import { Input } from 'flowbite-svelte';
	import { ChevronDownOutline, ChevronUpOutline, TrashBinOutline } from 'flowbite-svelte-icons';

	let {
		taskId,
		version,
		onComplete
	}: {
		taskId: number;
		/** Changes whenever the task does (its updatedAt): a new cycle may have unticked the items. */
		version?: string;
		/** Every item got ticked and the user chose to complete the task. */
		onComplete: () => void;
	} = $props();

	const MAX_TITLE = 500;

	let items = $state<ChecklistItem[]>([]);
	let failed = $state(false);
	let draft = $state('');
	let adding = $state(false);

	const done = $derived(items.filter((i) => i.done).length);

	$effect(() => {
		void version;
		const id = taskId;
		let current = true;
		apiGetAuth<ChecklistItem[]>(`/tasks/${id}/checklist`)
			.then((list) => {
				if (current) {
					items = list;
					failed = false;
				}
			})
			.catch(() => {
				if (current) failed = true;
			});
		return () => {
			current = false;
		};
	});

	const base = $derived(`/tasks/${taskId}/checklist`);

	function replace(item: ChecklistItem) {
		items = items.map((i) => (i.id === item.id ? item : i));
	}

	async function add(e: Event) {
		e.preventDefault();
		const title = draft.trim();
		if (!title || adding) return;
		adding = true;
		draft = '';
		try {
			const result = await apiPostAuth<ChecklistWriteResult>(base, { title });
			if (result.item) items = [...items, result.item];
		} catch (err) {
			draft = giveBack(title, draft);
			showToast(errMessage(err), 'error');
		} finally {
			adding = false;
		}
	}

	async function toggle(item: ChecklistItem, checked: boolean) {
		// Shown at once; put back if the save fails.
		replace({ ...item, done: checked });
		try {
			const result = await apiWriteQueued<ChecklistWriteResult>('PATCH', `${base}/${item.id}`, {
				done: checked
			});
			if (isQueued(result)) return;
			if (result.item) replace(result.item);
			if (checked && result.allDone) {
				const ok = await confirmDialog(t('tasks.checklist.completePrompt'), {
					confirmLabel: t('tasks.checklist.complete')
				});
				if (ok) onComplete();
			}
		} catch (err) {
			replace(item);
			showToast(errMessage(err), 'error');
		}
	}

	async function rename(item: ChecklistItem, title: string): Promise<boolean> {
		try {
			const result = await apiPatchAuth<ChecklistWriteResult>(`${base}/${item.id}`, { title });
			if (result.item) replace(result.item);
			return true;
		} catch (err) {
			showToast(errMessage(err), 'error');
			return false;
		}
	}

	async function remove(item: ChecklistItem) {
		try {
			await apiDeleteAuth(`${base}/${item.id}`);
			items = items.filter((i) => i.id !== item.id);
		} catch (err) {
			showToast(errMessage(err), 'error');
		}
	}

	async function move(index: number, by: -1 | 1) {
		const target = index + by;
		if (target < 0 || target >= items.length) return;
		const next = [...items];
		[next[index], next[target]] = [next[target], next[index]];
		const before = items;
		items = next;
		try {
			items = await apiPutAuth<ChecklistItem[]>(`${base}/order`, { ids: next.map((i) => i.id) });
		} catch (err) {
			items = before;
			showToast(errMessage(err), 'error');
		}
	}

	const ICON_BUTTON =
		'p-1 pointer-coarse:p-2 rounded text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-30 disabled:hover:text-gray-400';
</script>

{#if failed}
	<p class="text-xs text-red-700 dark:text-red-400 m-0">{t('tasks.checklist.loadFailed')}</p>
{:else}
	<div>
		{#if items.length}
			<p
				class="text-xs text-gray-500 dark:text-gray-400 m-0 mb-2"
				aria-label={t('tasks.checklist.countLabel', { done, total: items.length })}
			>
				{t('tasks.checklist.count', { done, total: items.length })}
			</p>
			<ul class="list-none p-0 m-0 flex flex-col gap-1">
				{#each items as item, i (item.id)}
					<li class="group flex items-start gap-2 text-sm">
						<input
							type="checkbox"
							class="rounded mt-1 shrink-0"
							checked={item.done}
							aria-label={t('tasks.checklist.itemLabel')}
							onchange={(e) => toggle(item, (e.target as HTMLInputElement).checked)}
						/>
						<div
							class="flex-1 min-w-0 {item.done
								? 'line-through text-gray-500 dark:text-gray-400'
								: 'text-gray-700 dark:text-gray-300'}"
						>
							<InlineText
								value={item.title}
								required
								maxlength={MAX_TITLE}
								label={t('tasks.checklist.editItem')}
								onSave={(v) => rename(item, v)}
							/>
						</div>
						<div
							class="flex items-center gap-0.5 shrink-0 opacity-60 group-hover:opacity-100 pointer-coarse:opacity-100"
						>
							<button
								type="button"
								class={ICON_BUTTON}
								disabled={i === 0}
								aria-label={t('tasks.checklist.moveUp')}
								onclick={() => move(i, -1)}
							>
								<ChevronUpOutline class="w-4 h-4" />
							</button>
							<button
								type="button"
								class={ICON_BUTTON}
								disabled={i === items.length - 1}
								aria-label={t('tasks.checklist.moveDown')}
								onclick={() => move(i, 1)}
							>
								<ChevronDownOutline class="w-4 h-4" />
							</button>
							<button
								type="button"
								class={ICON_BUTTON}
								aria-label={t('tasks.checklist.deleteItem')}
								onclick={() => remove(item)}
							>
								<TrashBinOutline class="w-4 h-4" />
							</button>
						</div>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('tasks.checklist.empty')}</p>
		{/if}
		<form class="mt-2" onsubmit={add}>
			<!-- Stays enabled while saving, so the focus remains here for the next item. -->
			<Input
				size="sm"
				placeholder={t('tasks.checklist.addPlaceholder')}
				aria-label={t('tasks.checklist.addLabel')}
				maxlength={MAX_TITLE}
				bind:value={draft}
			/>
		</form>
	</div>
{/if}
