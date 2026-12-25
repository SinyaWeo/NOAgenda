<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { onMount } from 'svelte';
	import { apiGetAll, apiGetAuth, apiPatchAuth } from '#lib/api.js';
	import { errMessage } from '#lib/errors.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { t, fmt } from '#lib/i18n/index.js';
	import type { Node, Project, Task } from '#lib/types.js';
	import { Alert, Button, Card } from 'flowbite-svelte';

	/** Archived projects and tasks themselves (not what is inside them), most recently changed first. */
	let items = $state<Node[]>([]);
	let loaded = $state(false);
	let error = $state('');
	let busy = $state<number | null>(null);

	async function load() {
		try {
			const [projects, tasks] = await Promise.all([
				apiGetAuth<Project[]>('/projects?archived=only'),
				apiGetAll<Task>('/tasks?archived=only&sort=updatedAt&order=DESC')
			]);
			items = [...projects, ...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
			error = '';
		} catch (e) {
			error = errMessage(e, t('archive.loadFailed'));
		} finally {
			loaded = true;
		}
	}
	onMount(load);

	const titleOf = (n: Node) => n.name ?? n.title ?? t('archive.untitled');
	const hrefOf = (n: Node) => `/${n.type === 'project' ? 'projects' : 'tasks'}/${n.id}`;

	/** Restoring a project is for its managers, a task for whoever may write in it. */
	const mayRestore = (n: Node) =>
		n.type === 'project' ? n.access === 'admin' : n.access === 'write' || n.access === 'admin';

	async function restore(n: Node) {
		busy = n.id;
		try {
			await apiPatchAuth(
				n.type === 'project' ? `/projects/${n.id}/unarchive` : `/nodes/${n.id}/unarchive`,
				{}
			);
			showToast(t('archive.restored'), 'success');
			await load();
		} catch (e) {
			showToast(errMessage(e, t('archive.restoreFailed')), 'error');
		} finally {
			busy = null;
		}
	}
</script>

<div class="max-w-3xl">
	<PageHeader title={t('archive.title')} subtitle={t('archive.hint')} />
	{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}
	<Card class="max-w-none">
		{#if loaded && !items.length && !error}
			<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('archive.empty')}</p>
		{:else}
			<ul class="list-none p-0 m-0">
				{#each items as n, i (`${n.type}-${n.id}`)}
					<li
						class="py-3 flex items-start justify-between gap-3 {i < items.length - 1
							? 'border-b border-gray-100 dark:border-gray-700'
							: ''}"
						data-archive-type={n.type}
					>
						<div class="min-w-0">
							<p class="text-sm font-medium text-gray-900 dark:text-white m-0 break-words">
								<a href={hrefOf(n)} class="hover:underline">{titleOf(n)}</a>
								<span class="text-xs font-normal text-gray-500 dark:text-gray-400">
									· {t(n.type === 'project' ? 'archive.type.project' : 'archive.type.task')}
								</span>
							</p>
							<p class="text-xs text-gray-500 dark:text-gray-400 m-0">{fmt.dateTime(n.updatedAt)}</p>
						</div>
						<div class="flex gap-2 shrink-0">
							<Button size="xs" color="light" href={hrefOf(n)}>{t('archive.open')}</Button>
							{#if mayRestore(n)}
								<Button size="xs" disabled={busy !== null} onclick={() => restore(n)}>
									{t('archive.restore')}
								</Button>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</Card>
</div>
