<script lang="ts">
	import { giveBack } from '#lib/draft.js';
	import { t, fmt } from '#lib/i18n/index.js';
	import InlineText from '#lib/components/InlineText.svelte';
	import type { Comment } from '#lib/types.js';
	import { Button, Card, Textarea } from 'flowbite-svelte';

	let {
		taskId,
		comments,
		currentUserId,
		canWrite,
		canModerate,
		onPostComment,
		onEditComment,
		onDeleteComment
	}: {
		taskId: number;
		comments: Comment[];
		currentUserId: number | undefined;
		/** Whether the user may comment here (a reader only reads). */
		canWrite: boolean;
		/** Whoever manages the task or its project may remove anybody's comment. */
		canModerate: boolean;
		onPostComment: (content: string) => Promise<boolean>;
		onEditComment: (id: number, content: string) => Promise<boolean>;
		onDeleteComment: (id: number) => void;
	} = $props();

	/** The most the API takes. */
	const MAX_LENGTH = 10_000;

	let newComment = $state('');
	let addingComment = $state(false);

	// Per-task input must not leak from the task we just left.
	$effect(() => {
		void taskId;
		newComment = '';
	});

	const isMine = (comment: Comment) => currentUserId != null && comment.author?.id === currentUserId;

	async function submitComment(e: Event) {
		e.preventDefault();
		if (!newComment.trim() || addingComment) return;
		const content = newComment;
		addingComment = true;
		newComment = '';
		try {
			if (!(await onPostComment(content))) newComment = giveBack(content, newComment, '\n');
		} finally {
			addingComment = false;
		}
	}
</script>

<!-- Comments -->
<Card class="mb-4 max-w-none">
	<h2 class="text-base font-semibold text-gray-900 dark:text-white mb-3">{t('tasks.comments.title')}</h2>
	{#if comments.length}
		<div class="mb-4">
			{#each comments as comment, i (comment.id)}
				<div
					data-testid="comment"
					class="flex flex-col gap-1 py-3 {i < comments.length - 1
						? 'border-b border-gray-100 dark:border-gray-700'
						: ''}"
				>
					<div class="flex items-center justify-between">
						<span class="text-sm font-bold text-primary-700 dark:text-primary-400">
							{comment.author?.username ?? t('common.deletedUser')}
						</span>
						<div class="flex items-center gap-2">
							<span class="text-xs text-gray-500 dark:text-gray-400">
								{fmt.dateTime(comment.createdAt)}
								{#if comment.editedAt}
									<span title={fmt.dateTime(comment.editedAt)}>· {t('tasks.comments.edited')}</span>
								{/if}
							</span>
							{#if canWrite && (isMine(comment) || canModerate)}
								<Button size="xs" color="light" onclick={() => onDeleteComment(comment.id)}>
									{t('common.delete')}
								</Button>
							{/if}
						</div>
					</div>
					<div class="text-sm text-gray-700 dark:text-gray-300">
						{#if canWrite && isMine(comment)}
							<InlineText
								value={comment.content}
								multiline
								required
								maxlength={MAX_LENGTH}
								label={t('tasks.comments.edit')}
								onSave={(text) => onEditComment(comment.id, text)}
							/>
						{:else}
							<p class="m-0 whitespace-pre-wrap break-words">{comment.content}</p>
						{/if}
					</div>
				</div>
			{/each}
		</div>
	{:else}
		<p class="text-sm text-gray-500 dark:text-gray-400 mb-4">{t('tasks.comments.empty')}</p>
	{/if}
	{#if canWrite}
		<form onsubmit={submitComment} class="flex flex-col gap-2">
			<Textarea
				bind:value={newComment}
				rows={3}
				maxlength={MAX_LENGTH}
				placeholder={t('tasks.comments.placeholder')}
				aria-label={t('tasks.comments.placeholder')}
				class="w-full"
				onkeydown={(e: KeyboardEvent) => {
					if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submitComment(e);
				}}
			/>
			<div class="flex items-center gap-3">
				<Button type="submit" size="sm" disabled={addingComment}>{t('tasks.comments.post')}</Button>
				<span class="text-xs text-gray-500 dark:text-gray-400">{t('tasks.comments.hint')}</span>
			</div>
		</form>
	{/if}
</Card>
