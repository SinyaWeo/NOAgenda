<script lang="ts">
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { showToast } from '#lib/toast.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { onMount } from 'svelte';
	import { apiGetAuth, apiPostAuth, apiPutAuth, apiDeleteAuth } from '#lib/api.js';
	import type { Label } from '#lib/types.js';
	import { Alert, Button, Card, Input } from 'flowbite-svelte';
	import { TagOutline } from 'flowbite-svelte-icons';
	import { t } from '#lib/i18n/index.js';
	import { isBuiltinLabel, labelTitle } from '#lib/labels.js';

	let labels = $state<Label[]>([]);
	const builtins = $derived(labels.filter(isBuiltinLabel));
	const mine = $derived(labels.filter((l) => !isBuiltinLabel(l)));
	let loading = $state(true);
	let error = $state('');
	let newTitle = $state('');
	let newColor = $state('#6366f1');
	let creating = $state(false);
	let editId = $state<number | null>(null);
	let editTitle = $state('');
	let editColor = $state('');

	async function loadLabels() {
		labels = await apiGetAuth<Label[]>('/labels');
	}

	async function createLabel() {
		if (creating || !newTitle.trim()) return;
		creating = true;
		try {
			await apiPostAuth('/labels', { title: newTitle, color: newColor });
			newTitle = '';
			await loadLabels();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		} finally {
			creating = false;
		}
	}

	async function saveEdit(id: number) {
		try {
			await apiPutAuth(`/labels/${id}`, { title: editTitle, color: editColor });
			editId = null;
			await loadLabels();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}

	async function deleteLabel(label: Label) {
		if (!(await confirmDialog(t('labels.confirmDelete', { name: labelTitle(label) })))) return;
		try {
			await apiDeleteAuth(`/labels/${label.id}`);
			await loadLabels();
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		}
	}

	function startEdit(label: Label) {
		editId = label.id;
		editTitle = label.title;
		editColor = label.color ?? '#6366f1';
	}

	onMount(async () => {
		try {
			await loadLabels();
		} catch (e: unknown) {
			error = errMessage(e);
		}
		loading = false;
	});
</script>

<PageHeader title={t('labels.title')} />
{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}

<Card class="max-w-none mb-4">
	<form
		onsubmit={(e) => {
			e.preventDefault();
			void createLabel();
		}}
		class="flex gap-2 items-center flex-wrap"
	>
		<Input
			type="text"
			bind:value={newTitle}
			placeholder={t('labels.newPlaceholder')}
			aria-label={t('labels.newPlaceholder')}
			maxlength={100}
			required
			class="flex-1 min-w-36"
		/>
		<input
			type="color"
			bind:value={newColor}
			class="w-9 h-9 p-0.5 border border-gray-300 dark:border-gray-600 rounded cursor-pointer bg-white dark:bg-gray-700"
			title={t('labels.pickColor')}
			aria-label={t('labels.pickColor')}
		/>
		<Button type="submit" disabled={creating}>{creating ? t('labels.adding') : t('labels.add')}</Button>
	</form>
</Card>

{#if loading}
	<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
{:else}
	{#if builtins.length}
		<h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-1">{t('labels.builtinHeading')}</h2>
		<p class="text-sm text-gray-500 dark:text-gray-400 mb-3">{t('labels.builtinHint')}</p>
		<Card class="max-w-none p-0 overflow-hidden mb-6">
			<ul class="flex flex-wrap gap-x-6 gap-y-3 p-4">
				{#each builtins as label (label.id)}
					<li class="flex items-center gap-2">
						<span class="color-dot shrink-0" style="--dot-color:{label.color ?? '#6366f1'}"></span>
						<span class="font-medium text-gray-900 dark:text-white">{labelTitle(label)}</span>
					</li>
				{/each}
			</ul>
		</Card>
	{/if}

	<h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-3">{t('labels.mineHeading')}</h2>
	{#if mine.length === 0}
		<div class="text-center py-12 text-gray-500 dark:text-gray-400">
			<TagOutline class="w-12 h-12 mx-auto mb-3" />
			<p>{t('labels.empty')}</p>
		</div>
	{:else}
		<Card class="max-w-none p-0 overflow-hidden">
			{#each mine as label, i (label.id)}
				<div
					class="flex items-center gap-3 p-4 {i < mine.length - 1
						? 'border-b border-gray-100 dark:border-gray-700'
						: ''}"
				>
					{#if editId === label.id}
						<Input
							type="text"
							bind:value={editTitle}
							aria-label={t('labels.nameLabel')}
							maxlength={100}
							class="flex-1"
						/>
						<input
							type="color"
							bind:value={editColor}
							aria-label={t('labels.pickColor')}
							class="w-9 h-9 p-0.5 border border-gray-300 dark:border-gray-600 rounded cursor-pointer bg-white dark:bg-gray-700"
						/>
						<Button size="sm" onclick={() => saveEdit(label.id)}>{t('common.save')}</Button>
						<Button size="sm" color="light" onclick={() => (editId = null)}>{t('common.cancel')}</Button>
					{:else}
						<span class="color-dot shrink-0" style="--dot-color:{label.color ?? '#6366f1'}"></span>
						<span class="flex-1 font-medium text-gray-900 dark:text-white">{label.title}</span>
						<div class="flex gap-2 shrink-0">
							<Button size="sm" color="light" onclick={() => startEdit(label)}>{t('common.edit')}</Button>
							<Button size="sm" color="red" outline onclick={() => deleteLabel(label)}>
								{t('common.delete')}
							</Button>
						</div>
					{/if}
				</div>
			{/each}
		</Card>
	{/if}
{/if}
