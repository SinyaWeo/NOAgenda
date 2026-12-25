<script lang="ts">
	import { showSaved } from '#lib/keep-control.js';
	import IdeaActions from '#lib/components/IdeaActions.svelte';
	import { Card, Checkbox } from 'flowbite-svelte';
	import { LightbulbOutline } from 'flowbite-svelte-icons';
	import { fmt, t } from '#lib/i18n/index.js';
	import type { Idea, IdeaTarget } from '#lib/types-misc.js';
	import type { Project } from '#lib/types.js';

	interface Props {
		/** The project's open ideas the viewer can see (their own and those shared with their teams). */
		ideas: Idea[];
		/** Tick one of the viewer's own ideas off. */
		onDone: (idea: Idea) => void | Promise<void>;
		/** Turn one of the viewer's own ideas into a task (in this project) or a new project. */
		onConvert: (idea: Idea, to: IdeaTarget) => void | Promise<void>;
		/** Where an idea can be moved (other open projects). */
		projects: Project[];
		/** File one of the viewer's own ideas under another project, or take it out of this one (null). */
		onMove: (idea: Idea, project: Project | null) => void | Promise<void>;
	}
	let { ideas, onDone, onConvert, projects, onMove }: Props = $props();
</script>

<section class="mb-4" aria-labelledby="project-ideas-title">
	<div class="flex items-center gap-2 mb-2">
		<LightbulbOutline class="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
		<h3 id="project-ideas-title" class="text-sm font-semibold text-gray-700 dark:text-gray-300 m-0">
			{t('ideas.inProject.title')}
			<span class="font-normal text-xs text-gray-500 dark:text-gray-400">({ideas.length})</span>
		</h3>
		<a href="/ideas" class="ml-auto text-xs text-primary-700 dark:text-primary-400 hover:underline">
			{t('ideas.inProject.all')}
		</a>
	</div>
	{#if ideas.length}
		<Card class="p-0 overflow-hidden max-w-none">
			{#each ideas as idea, i (idea.id)}
				<div
					class="flex items-center gap-2.5 px-4 py-2.5 {i < ideas.length - 1
						? 'border-b border-gray-100 dark:border-gray-700'
						: ''}"
				>
					{#if idea.isMine}
						<Checkbox
							checked={false}
							onchange={(e) => showSaved(e.currentTarget as HTMLInputElement, onDone(idea), () => false)}
							aria-label={t('ideas.done')}
							title={t('ideas.done')}
							class="shrink-0"
						/>
					{/if}
					<span class="flex-1 min-w-0 truncate text-gray-800 dark:text-gray-200" title={idea.text}>
						{idea.text.split('\n', 1)[0]}
					</span>
					<span class="text-xs text-gray-500 dark:text-gray-400 shrink-0">
						{#if !idea.isMine}
							{t('ideas.sharedBy', { name: idea.owner?.name || idea.owner?.username || '' })} ·
						{/if}
						<time datetime={idea.createdAt}>{fmt.date(idea.createdAt)}</time>
					</span>
					{#if idea.isMine}
						<IdeaActions
							{idea}
							idPrefix="project-idea"
							{projects}
							onMove={(p) => onMove(idea, p)}
							onConvert={(to) => onConvert(idea, to)}
							onUnfile={() => onMove(idea, null)}
							openHref="/ideas#idea-{idea.id}"
						/>
					{/if}
				</div>
			{/each}
		</Card>
	{:else}
		<p class="text-sm text-gray-500 dark:text-gray-400 m-0">{t('ideas.inProject.empty')}</p>
	{/if}
	<p class="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-0">{t('ideas.inProject.hint')}</p>
</section>
