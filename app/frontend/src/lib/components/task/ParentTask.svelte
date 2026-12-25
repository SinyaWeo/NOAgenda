<script lang="ts">
	import { t } from '#lib/i18n/index.js';

	/** Next to a subtask in a list: the task it is part of. */
	let { title, class: klass = 'text-xs' }: { title?: string | null; class?: string } = $props();
</script>

{#if title}
	<span class="text-gray-500 dark:text-gray-400 {klass}" title={t('views.subtaskOf', { title })}>
		<span aria-hidden="true">↳ {title}</span>
		<span class="sr-only">{t('views.subtaskOf', { title })}</span>
	</span>
{/if}
