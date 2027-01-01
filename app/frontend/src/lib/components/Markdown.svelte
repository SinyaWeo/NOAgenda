<script lang="ts">
	import { t } from '#lib/i18n/index.js';
	import { parseMarkdown, type Align, type Block, type Inline } from '#lib/markdown.js';

	/**
	 * A Markdown text, drawn from the parts `parseMarkdown` finds: never `{@html}`. Anybody who may write in the item
	 * wrote it, so it must not be able to bring scripts, load anything or lead somewhere unexpected.
	 */
	let { text }: { text: string } = $props();

	const blocks = $derived(parseMarkdown(text));

	const HEADINGS: Record<number, string> = {
		2: 'text-xl font-bold mt-6 mb-2',
		3: 'text-lg font-semibold mt-5 mb-2',
		4: 'text-base font-semibold mt-4 mb-1',
		5: 'text-sm font-semibold mt-4 mb-1',
		6: 'text-sm font-semibold mt-4 mb-1'
	};
	const ALIGN = { left: 'text-left', center: 'text-center', right: 'text-right' };
	const align = (a: Align) => (a ? ALIGN[a] : 'text-left');
</script>

{#snippet inline(parts: Inline[])}
	{#each parts as part, i (i)}
		{#if part.kind === 'text'}{part.text}{:else if part.kind === 'code'}<code
				class="rounded bg-gray-100 dark:bg-gray-700 px-1 py-0.5 text-[0.9em] break-words"
			>
				{part.text}
			</code>{:else if part.kind === 'break'}<br />{:else if part.kind === 'strong'}<strong>
				{@render inline(part.children)}
			</strong>{:else if part.kind === 'em'}<em>
				{@render inline(part.children)}
			</em>{:else if part.kind === 'del'}<del>{@render inline(part.children)}</del>{:else}<a
				href={part.href}
				target="_blank"
				rel="noopener noreferrer"
				class="text-primary-700 dark:text-primary-400 underline hover:no-underline break-words"
			>
				{@render inline(part.children)}
			</a>{/if}
	{/each}
{/snippet}

{#snippet many(parts: Block[])}
	{#each parts as block, i (i)}
		{#if block.kind === 'heading'}
			<svelte:element
				this={`h${block.level}`}
				class="{HEADINGS[block.level]} first:mt-0 text-gray-900 dark:text-white break-words"
			>
				{@render inline(block.children)}
			</svelte:element>
		{:else if block.kind === 'paragraph'}
			<p class="{block.tight ? 'm-0' : 'mt-0 mb-3 last:mb-0'} break-words">
				{@render inline(block.children)}
			</p>
		{:else if block.kind === 'plain'}
			<p class="mt-0 mb-3 last:mb-0 whitespace-pre-wrap break-words">{block.text}</p>
		{:else if block.kind === 'code'}
			<pre
				class="mt-0 mb-3 last:mb-0 rounded-lg bg-gray-100 dark:bg-gray-700 p-3 text-sm whitespace-pre-wrap break-words"><code
					>{block.text}</code
				></pre>
		{:else if block.kind === 'quote'}
			<blockquote class="mt-0 mb-3 last:mb-0 border-l-4 border-gray-300 dark:border-gray-600 pl-3">
				{@render many(block.children)}
			</blockquote>
		{:else if block.kind === 'list'}
			<svelte:element
				this={block.ordered ? 'ol' : 'ul'}
				start={block.ordered && block.start !== 1 ? block.start : undefined}
				class="mt-0 mb-3 last:mb-0 pl-6 {block.ordered ? 'list-decimal' : 'list-disc'}"
			>
				{#each block.items as item, at (at)}
					<li class="my-1 {item.checked === null ? '' : 'list-none -ml-5 flex gap-2'}">
						{#if item.checked !== null}
							<span class="shrink-0" aria-hidden="true">{item.checked ? '☑\uFE0E' : '☐'}</span>
							<div class="min-w-0 flex-1">
								<span class="sr-only">
									{t(item.checked ? 'documents.markdown.checked' : 'documents.markdown.unchecked')}
								</span>
								{@render many(item.children)}
							</div>
						{:else}
							{@render many(item.children)}
						{/if}
					</li>
				{/each}
			</svelte:element>
		{:else if block.kind === 'table'}
			<!-- A wide table scrolls, so the keyboard must be able to reach it. -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div
				role="region"
				aria-label={t('documents.markdown.table')}
				tabindex="0"
				class="mt-0 mb-3 last:mb-0 overflow-x-auto"
			>
				<table class="border-collapse text-sm">
					<thead>
						<tr>
							{#each block.header as cell, at (at)}
								<th
									class="border border-gray-300 dark:border-gray-600 px-2 py-1 font-semibold {align(
										block.align[at]
									)}"
								>
									{@render inline(cell)}
								</th>
							{/each}
						</tr>
					</thead>
					<tbody>
						{#each block.rows as row, r (r)}
							<tr>
								{#each row as cell, at (at)}
									<td
										class="border border-gray-300 dark:border-gray-600 px-2 py-1 align-top {align(
											block.align[at]
										)}"
									>
										{@render inline(cell)}
									</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<hr class="my-4 border-gray-200 dark:border-gray-700" />
		{/if}
	{/each}
{/snippet}

<div class="text-gray-800 dark:text-gray-200" data-testid="markdown">{@render many(blocks)}</div>
