<script lang="ts">
	import { showSaved } from '#lib/keep-control.js';
	import { giveBack } from '#lib/draft.js';
	import { singleUserMode } from '#lib/appConfig.svelte.js';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { convertIdea } from '#lib/convert-idea.js';
	import { errMessage } from '#lib/errors.js';
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { apiDeleteAuth, apiGetAll, apiGetAuth, apiPostAuth, apiPutAuth } from '#lib/api.js';
	import { apiWriteQueued, isQueued } from '#lib/outbox.svelte.js';
	import { getCurrentUser } from '#lib/auth.svelte.js';
	import type { Idea, IdeaTarget, Team } from '#lib/types-misc.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { Project } from '#lib/types.js';
	import { Alert, Button, Card, Checkbox, Select, Textarea } from 'flowbite-svelte';
	import DocumentsPanel from '#lib/components/DocumentsPanel.svelte';
	import IdeaActions from '#lib/components/IdeaActions.svelte';
	import TaskVersionHistory from '#lib/components/task/TaskVersionHistory.svelte';
	import { LightbulbOutline } from 'flowbite-svelte-icons';
	import { t, fmt } from '#lib/i18n/index.js';

	let ideas = $state<Idea[]>([]);
	let projects = $state<Project[]>([]);
	let teams = $state<Team[]>([]);
	let loading = $state(true);
	let error = $state('');

	let newText = $state('');
	let newProjectId = $state('');
	let creating = $state(false);

	let editId = $state<number | null>(null);
	let editText = $state('');
	/** The text the open editor started with. */
	let editedFrom = '';
	let shareId = $state<number | null>(null);
	let historyId = $state<number | null>(null);
	/** The idea whose documents are shown (`?documents=<id>` opens them). */
	let documentsId = $state<number | null>(null);
	/** Bumped on every save, so an open history reloads. */
	let historyVersion = $state(0);
	let showDone = $state(false);
	/** The idea opened from elsewhere (`/ideas#idea-<id>`, e.g. by double-clicking it on the mind map). */
	let highlightId = $state<number | null>(null);

	const openIdeas = $derived(ideas.filter((i) => !i.done));
	const doneIdeas = $derived(ideas.filter((i) => i.done));

	/** Where an idea can be moved: any open project but its own. */
	const moveTargets = (idea: Idea) => projects.filter((p) => !p.isArchived && p.id !== idea.project?.id);

	async function setDone(idea: Idea, done: boolean) {
		try {
			const saved = await apiWriteQueued<Idea>('PUT', `/ideas/${idea.id}`, { done });
			replace(isQueued(saved) ? { ...idea, done } : saved);
		} catch (e: unknown) {
			showToast(errMessage(e, t('ideas.saveFailed')), 'error');
		}
	}

	async function convert(idea: Idea, to: IdeaTarget) {
		if (await convertIdea(idea.id, to)) ideas = ideas.filter((i) => i.id !== idea.id);
	}

	/** File the idea under `project` (or take it out of its project with null), with Undo. */
	async function moveIdea(idea: Idea, project: Project | null) {
		try {
			replace(await apiPutAuth<Idea>(`/ideas/${idea.id}`, { projectId: project?.id ?? null }));
			const undo = {
				label: t('common.undo'),
				run: async () => {
					try {
						// Moving clears the Inbox flag, so put that back too.
						const back = { projectId: idea.project?.id ?? null, ...(idea.inbox ? { inbox: true } : {}) };
						replace(await apiPutAuth<Idea>(`/ideas/${idea.id}`, back));
					} catch (e: unknown) {
						showToast(errMessage(e, t('ideas.saveFailed')), 'error');
					}
				}
			};
			const message = project ? t('ideas.moved', { project: project.name ?? '' }) : t('ideas.unfiled');
			showToast(message, 'success', undefined, undo);
		} catch (e: unknown) {
			showToast(errMessage(e, t('ideas.saveFailed')), 'error');
		}
	}

	async function startEdit(idea: Idea) {
		if (!(await closeEdit())) return;
		editId = idea.id;
		editText = editedFrom = idea.text;
	}

	/** Leave the open editor; what was written is thrown away only after a question. False: it stays open. */
	async function closeEdit(): Promise<boolean> {
		if (
			editId !== null &&
			editText !== editedFrom &&
			!(await confirmDialog(t('common.discard.question'), { confirmLabel: t('common.discard.confirm') }))
		)
			return false;
		editId = null;
		return true;
	}

	/** Open or close the history or share panel under a card. */
	function toggle(panel: 'history' | 'share', id: number) {
		if (panel === 'history') historyId = historyId === id ? null : id;
		else shareId = shareId === id ? null : id;
	}

	function replace(updated: Idea) {
		ideas = ideas.map((i) => (i.id === updated.id ? updated : i));
	}

	async function createIdea() {
		const text = newText.trim();
		if (!text || creating) return;
		creating = true;
		newText = '';
		try {
			const created = await apiPostAuth<Idea>('/ideas', {
				text,
				...(newProjectId ? { projectId: Number(newProjectId) } : {})
			});
			ideas = [created, ...ideas];
		} catch (e: unknown) {
			newText = giveBack(text, newText, '\n');
			showToast(errMessage(e, t('ideas.saveFailed')), 'error');
		} finally {
			creating = false;
		}
	}

	async function saveEdit(id: number) {
		if (!editText.trim()) return;
		try {
			replace(await apiPutAuth<Idea>(`/ideas/${id}`, { text: editText.trim() }));
			historyVersion++;
			editId = null;
		} catch (e: unknown) {
			showToast(errMessage(e, t('ideas.saveFailed')), 'error');
		}
	}

	async function deleteIdea(id: number) {
		if (!(await confirmDialog(t('ideas.confirmDelete'), { confirmLabel: t('common.moveToTrash') }))) return;
		try {
			await apiDeleteAuth(`/ideas/${id}`);
			ideas = ideas.filter((i) => i.id !== id);
		} catch (e: unknown) {
			showToast(errMessage(e, t('ideas.saveFailed')), 'error');
		}
	}

	/** The latest change of who an idea is shared with. */
	let sharing: Promise<void> = Promise.resolve();

	/** One after another: the whole list of teams is sent, so each change starts from what the one before it saved. */
	function toggleTeam(ideaId: number, teamId: number, on: boolean): Promise<void> {
		const before = sharing;
		sharing = (async () => {
			await before;
			await shareWith(ideaId, teamId, on);
		})();
		return sharing;
	}

	async function shareWith(ideaId: number, teamId: number, on: boolean) {
		const idea = ideas.find((i) => i.id === ideaId);
		if (!idea) return;
		const others = idea.sharedTeamIds.filter((id) => id !== teamId);
		const teamIds = on ? [...others, teamId] : others;
		try {
			replace(await apiPutAuth<Idea>(`/ideas/${idea.id}/teams`, { teamIds }));
		} catch (e: unknown) {
			showToast(errMessage(e, t('ideas.saveFailed')), 'error');
		}
	}

	onMount(async () => {
		if (!(await getCurrentUser())) {
			goto('/user/login');
			return;
		}
		try {
			[ideas, projects, teams] = await Promise.all([
				apiGetAll<Idea>('/ideas'),
				apiGetAuth<Project[]>('/projects'),
				// No teams to share with in single-user mode (the call is refused there).
				singleUserMode.current ? Promise.resolve([]) : apiGetAuth<Team[]>('/teams').catch((): Team[] => [])
			]);
		} catch (e: unknown) {
			error = errMessage(e);
		}
		loading = false;
		await revealLinkedIdea();
	});

	/** Scroll to and highlight the idea named in the URL fragment, if it is on the page. */
	async function revealLinkedIdea() {
		const id = Number(/^#idea-(\d+)$/.exec(page.url.hash)?.[1]);
		const idea = ideas.find((i) => i.id === id);
		if (!idea) return;
		if (idea.done) showDone = true;
		if (Number(page.url.searchParams.get('documents')) === id) documentsId = id;
		highlightId = idea.id;
		await tick();
		document.getElementById(`idea-${idea.id}`)?.scrollIntoView({ block: 'center' });
	}
</script>

<PageHeader title={t('ideas.title')} subtitle={t('ideas.subtitle')} />
{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}

<!-- Same width as the dashboard's quick-add card: full width, half from lg up. -->
<div class="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-4">
	<Card class="max-w-none p-4 h-full">
		<form
			onsubmit={(e) => {
				e.preventDefault();
				void createIdea();
			}}
			class="flex w-full flex-col gap-2"
		>
			<Textarea
				bind:value={newText}
				rows={4}
				placeholder={t('ideas.newPlaceholder')}
				aria-label={t('ideas.newPlaceholder')}
				required
			/>
			<div class="flex gap-2 items-center flex-wrap">
				<Select
					placeholder=""
					bind:value={newProjectId}
					aria-label={t('ideas.project')}
					class="flex-1 min-w-36"
				>
					<option value="">{t('ideas.noProject')}</option>
					{#each projects as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}
				</Select>
				<Button type="submit" disabled={creating || !newText.trim()}>
					{creating ? t('ideas.adding') : t('ideas.add')}
				</Button>
			</div>
		</form>
	</Card>
</div>

{#if loading}
	<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
{:else if ideas.length === 0}
	<div class="text-center py-12 text-gray-500 dark:text-gray-400">
		<LightbulbOutline class="w-12 h-12 mx-auto mb-3" />
		<p>{t('ideas.empty')}</p>
	</div>
{:else}
	<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
		{#each openIdeas as idea (idea.id)}{@render ideaCard(idea)}{/each}
	</div>
	{#if doneIdeas.length}
		<button
			type="button"
			class="mt-4 mb-2 text-sm text-primary-700 dark:text-primary-400 hover:underline"
			aria-expanded={showDone}
			onclick={() => (showDone = !showDone)}
		>
			{showDone
				? t('ideas.hideCompleted', { count: doneIdeas.length })
				: t('ideas.showCompleted', { count: doneIdeas.length })}
		</button>
		{#if showDone}
			<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
				{#each doneIdeas as idea (idea.id)}{@render ideaCard(idea)}{/each}
			</div>
		{/if}
	{/if}
{/if}

{#snippet ideaCard(idea: Idea)}
	<Card
		id="idea-{idea.id}"
		class="max-w-none p-4 flex flex-col gap-3 scroll-mt-4 {highlightId === idea.id
			? 'ring-2 ring-primary-500'
			: ''}"
	>
		<div class="flex items-start justify-between gap-2 text-xs text-gray-500 dark:text-gray-400">
			<span class="min-w-0 truncate">
				{#if !idea.isMine}
					{t('ideas.sharedBy', {
						name: idea.owner?.name || idea.owner?.username || ''
					})}
				{:else if idea.project}
					<a href="/projects/{idea.project.id}" class="hover:underline">{idea.project.name}</a>
				{/if}
			</span>
			<time class="shrink-0" datetime={idea.createdAt}>{fmt.date(idea.createdAt)}</time>
		</div>

		{#if editId === idea.id}
			<Textarea bind:value={editText} rows={4} aria-label={t('common.edit')} />
			<div class="flex gap-2">
				<Button size="sm" onclick={() => saveEdit(idea.id)}>{t('common.save')}</Button>
				<Button size="sm" color="light" onclick={closeEdit}>
					{t('common.cancel')}
				</Button>
			</div>
		{:else}
			<div class="flex items-start gap-2">
				{#if idea.isMine}
					<Checkbox
						checked={idea.done}
						onchange={(e) => {
							const box = e.currentTarget as HTMLInputElement;
							void showSaved(box, setDone(idea, box.checked), () => idea.done);
						}}
						aria-label={t('ideas.done')}
						title={t('ideas.done')}
						class="shrink-0 mt-1"
					/>
				{/if}
				{#if idea.isMine && !idea.done}
					<button
						type="button"
						class="text-left whitespace-pre-wrap break-words cursor-text text-gray-900 dark:text-white"
						title={t('ideas.clickToEdit')}
						onclick={() => {
							// Selecting text to copy it is not a request to edit.
							if (!window.getSelection()?.toString()) void startEdit(idea);
						}}
					>
						{idea.text}
					</button>
				{:else}
					<p
						class="whitespace-pre-wrap break-words m-0 {idea.done
							? 'line-through text-gray-500 dark:text-gray-400'
							: 'text-gray-900 dark:text-white'}"
					>
						{idea.text}
					</p>
				{/if}
			</div>
			<div class="flex items-center gap-2 mt-auto">
				<button
					type="button"
					class="min-h-6 bg-transparent border-0 p-0 text-xs text-primary-700 dark:text-primary-400 underline cursor-pointer"
					aria-expanded={documentsId === idea.id}
					onclick={() => (documentsId = documentsId === idea.id ? null : idea.id)}
				>
					{t('documents.title')}
				</button>
				{#if idea.isMine}
					{#if idea.sharedTeamIds.length}
						<p class="text-xs text-gray-500 dark:text-gray-400 m-0">
							{t('ideas.sharedWithCount', { count: idea.sharedTeamIds.length })}
						</p>
					{/if}
					<div class="ml-auto">
						<IdeaActions
							{idea}
							projects={moveTargets(idea)}
							onMove={(p) => moveIdea(idea, p)}
							onConvert={(to) => convert(idea, to)}
							onUnfile={() => moveIdea(idea, null)}
							onEdit={() => startEdit(idea)}
							onShare={singleUserMode.current ? undefined : () => toggle('share', idea.id)}
							onHistory={() => toggle('history', idea.id)}
							onDelete={() => deleteIdea(idea.id)}
						/>
					</div>
				{/if}
			</div>
			{#if documentsId === idea.id}
				<div class="border-t border-gray-100 dark:border-gray-700 pt-2">
					<DocumentsPanel type="idea" itemId={idea.id} canWrite={idea.isMine} />
				</div>
			{/if}
			{#if idea.isMine}
				{#if historyId === idea.id}
					<div class="border-t border-gray-100 dark:border-gray-700 pt-2">
						<TaskVersionHistory
							taskId={idea.id}
							version={historyVersion}
							listPath="/ideas/{idea.id}/history"
							restorePath={(rev) => `/ideas/${idea.id}/history/${rev}/restore`}
							showTitle={false}
							onRestored={(updated: Idea) => {
								replace(updated);
								historyVersion++;
							}}
						/>
					</div>
				{/if}
				{#if shareId === idea.id}
					<div class="border-t border-gray-100 dark:border-gray-700 pt-2">
						<p class="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
							{t('ideas.shareWith')}
						</p>
						{#if teams.length === 0}
							<p class="text-sm text-gray-500 dark:text-gray-400">{t('ideas.noTeams')}</p>
						{:else}
							<div class="flex flex-col gap-1">
								{#each teams as team (team.id)}
									<Checkbox
										checked={idea.sharedTeamIds.includes(team.id)}
										onchange={(e) => {
											const box = e.currentTarget as HTMLInputElement;
											void showSaved(box, toggleTeam(idea.id, team.id, box.checked), () =>
												idea.sharedTeamIds.includes(team.id)
											);
										}}
									>
										{team.name}
									</Checkbox>
								{/each}
							</div>
						{/if}
					</div>
				{/if}
			{/if}
		{/if}
	</Card>
{/snippet}
