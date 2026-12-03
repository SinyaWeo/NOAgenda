<script lang="ts">
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import InlineText from '#lib/components/InlineText.svelte';
	import UseTemplateDialog from '#lib/components/UseTemplateDialog.svelte';
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { apiDeleteAuth, apiGetAuth, apiPatchAuth } from '#lib/api.js';
	import { errMessage } from '#lib/errors.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import type { TemplateDetail, TemplateNode, TemplateSummary } from '#lib/types-misc.js';
	import { Alert, Button, Card } from 'flowbite-svelte';

	let items = $state<TemplateSummary[]>([]);
	let loaded = $state(false);
	let error = $state('');
	let busy = $state(false);
	let using = $state<TemplateSummary | null>(null);
	/** Loaded previews, by `rowKey`. */
	const previews = new SvelteMap<string, TemplateNode>();

	const builtins = $derived(items.filter((i) => i.builtIn));
	const mine = $derived(items.filter((i) => !i.builtIn));
	const rowKey = (i: TemplateSummary) => (i.builtIn ? `b:${i.key}` : `m:${i.id}`);
	/** What a preview lists: what is inside the project or task (or the task itself when it has nothing below). */
	function previewNodes(i: TemplateSummary): TemplateNode[] {
		const root = previews.get(rowKey(i));
		if (!root) return [];
		return root.children.length ? root.children : [root];
	}

	async function load() {
		try {
			items = await apiGetAuth<TemplateSummary[]>('/templates');
			error = '';
		} catch (e) {
			error = errMessage(e, t('templates.loadFailed'));
		} finally {
			loaded = true;
		}
	}
	onMount(load);

	async function togglePreview(i: TemplateSummary) {
		const key = rowKey(i);
		if (previews.has(key)) {
			previews.delete(key);
			return;
		}
		try {
			const detail = await apiGetAuth<TemplateDetail>(
				i.builtIn ? `/templates/builtin/${i.key}` : `/templates/${i.id}`
			);
			previews.set(key, detail.tree.root);
		} catch (e) {
			showToast(errMessage(e, t('templates.previewFailed')), 'error');
		}
	}

	async function rename(i: TemplateSummary, name: string): Promise<boolean> {
		try {
			await apiPatchAuth(`/templates/${i.id}`, { name });
			showToast(t('templates.renamed'), 'success');
			await load();
			return true;
		} catch (e) {
			showToast(errMessage(e, t('templates.renameFailed')), 'error');
			return false;
		}
	}

	async function remove(i: TemplateSummary) {
		if (!(await confirmDialog(t('templates.confirmDelete', { name: i.name })))) return;
		busy = true;
		try {
			await apiDeleteAuth(`/templates/${i.id}`);
			previews.delete(rowKey(i));
			showToast(t('templates.deleted'), 'success');
			await load();
		} catch (e) {
			showToast(errMessage(e, t('templates.deleteFailed')), 'error');
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head>
	<title>{t('templates.title')}</title>
</svelte:head>

{#snippet tree(nodes: TemplateNode[])}
	<ul class="list-none m-0 pl-4 border-l border-gray-200 dark:border-gray-700">
		{#each nodes as n, idx (idx)}
			<li class="text-sm text-gray-700 dark:text-gray-300 py-0.5">
				{n.title}
				{#if n.due}
					<span class="text-xs text-gray-500 dark:text-gray-400">
						· {t('templates.dueDay', { day: n.due.day + 1 })}
					</span>
				{/if}
				{#if n.repeatAfter}
					<span class="text-xs text-gray-500 dark:text-gray-400">· {t('templates.repeats')}</span>
				{/if}
				{#if n.checklist?.length}
					<ul class="list-none m-0 pl-4" aria-label={t('templates.checklistItems')}>
						{#each n.checklist as item, itemIdx (itemIdx)}
							<li class="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400 py-0.5">
								<span
									class="inline-block w-3 h-3 rounded-sm border border-gray-400 dark:border-gray-500 shrink-0"
									aria-hidden="true"
								></span>
								{item}
							</li>
						{/each}
					</ul>
				{/if}
				{#if n.children.length}{@render tree(n.children)}{/if}
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet row(i: TemplateSummary, last: boolean)}
	<li
		class="py-3 {last ? '' : 'border-b border-gray-100 dark:border-gray-700'}"
		data-template={i.builtIn ? i.key : i.id}
	>
		<div class="flex items-start justify-between gap-3">
			<div class="min-w-0">
				{#if i.builtIn}
					<p class="text-sm font-medium text-gray-900 dark:text-white m-0 break-words">{i.name}</p>
				{:else}
					<InlineText
						value={i.name}
						required
						maxlength={255}
						label={t('templates.rename')}
						onSave={(v) => rename(i, v)}
					>
						{#snippet display()}
							<p class="text-sm font-medium text-gray-900 dark:text-white m-0 break-words">{i.name}</p>
						{/snippet}
					</InlineText>
				{/if}
				<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
					{t(`templates.kind.${i.kind}`)} · {t('templates.taskCount', { count: i.taskCount })}
				</p>
				{#if i.description}
					<p class="text-xs text-gray-500 dark:text-gray-400 m-0 mt-1 break-words">{i.description}</p>
				{/if}
			</div>
			<div class="flex gap-2 shrink-0">
				<Button size="xs" color="light" onclick={() => togglePreview(i)}>
					{previews.has(rowKey(i)) ? t('templates.hidePreview') : t('templates.preview')}
				</Button>
				<Button size="xs" disabled={busy} onclick={() => (using = i)}>{t('templates.useAction')}</Button>
				{#if !i.builtIn}
					<Button size="xs" color="light" disabled={busy} onclick={() => remove(i)}>
						{t('templates.delete')}
					</Button>
				{/if}
			</div>
		</div>
		{#if previews.has(rowKey(i))}
			<div class="mt-2">{@render tree(previewNodes(i))}</div>
		{/if}
	</li>
{/snippet}

<div class="max-w-3xl">
	<PageHeader title={t('templates.title')} subtitle={t('templates.hint')} />
	{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}
	{#if loaded && !error}
		<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-2">{t('templates.mine')}</h2>
		<Card class="max-w-none mb-6">
			{#if !mine.length}
				<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('templates.mineEmpty')}</p>
			{:else}
				<ul class="list-none p-0 m-0">
					{#each mine as i, idx (rowKey(i))}
						{@render row(i, idx === mine.length - 1)}
					{/each}
				</ul>
			{/if}
		</Card>
		<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-2">{t('templates.builtin')}</h2>
		<Card class="max-w-none">
			<ul class="list-none p-0 m-0">
				{#each builtins as i, idx (rowKey(i))}
					{@render row(i, idx === builtins.length - 1)}
				{/each}
			</ul>
		</Card>
	{/if}
</div>

<UseTemplateDialog template={using} onclose={() => (using = null)} />
