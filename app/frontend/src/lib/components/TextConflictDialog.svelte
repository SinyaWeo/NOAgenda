<script lang="ts">
	import { Button } from 'flowbite-svelte';
	import Modal from '#lib/components/Modal.svelte';
	import { t } from '#lib/i18n/index.js';
	import { pendingConflict, type TextChoice } from '#lib/textConflict.svelte.js';

	// Writable derived: opens with the question; Escape or X set it to false, which counts as "go on editing".
	let open = $derived(pendingConflict.current !== null);

	$effect(() => {
		if (!open && pendingConflict.current) answer(null);
	});

	function answer(choice: TextChoice) {
		const asked = pendingConflict.current;
		pendingConflict.current = null;
		asked?.resolve(choice);
	}

	const texts = $derived([
		{ id: 'mine', label: t('common.textConflict.mine'), text: pendingConflict.current?.mine },
		{ id: 'theirs', label: t('common.textConflict.theirs'), text: pendingConflict.current?.theirs }
	]);
</script>

<Modal title={t('common.textConflict.title')} bind:open size="lg" aria-describedby="text-conflict-intro">
	<p id="text-conflict-intro" class="text-sm text-gray-600 dark:text-gray-300 m-0">
		{t('common.textConflict.intro')}
	</p>
	<div class="grid gap-4 sm:grid-cols-2 mt-4">
		{#each texts as side (side.id)}
			<section class="min-w-0">
				<h4 id="text-conflict-{side.id}" class="text-sm font-semibold text-gray-900 dark:text-white m-0 mb-1">
					{side.label}
				</h4>
				<!-- A long text scrolls, so the keyboard must be able to reach it. -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					role="region"
					aria-labelledby="text-conflict-{side.id}"
					tabindex="0"
					data-testid="text-conflict-{side.id}"
					class="max-h-60 overflow-y-auto p-3 rounded-lg border border-gray-200 dark:border-gray-600 text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap break-words"
				>
					{side.text || t('common.textConflict.empty')}
				</div>
			</section>
		{/each}
	</div>
	<div class="flex flex-wrap justify-end gap-2 mt-4">
		<Button color="light" data-autofocus onclick={() => answer(null)}>{t('common.textConflict.edit')}</Button>
		<Button color="light" onclick={() => answer('theirs')}>{t('common.textConflict.keepTheirs')}</Button>
		<Button onclick={() => answer('mine')}>{t('common.textConflict.keepMine')}</Button>
	</div>
</Modal>
