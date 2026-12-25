<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Alert, Button } from 'flowbite-svelte';
	import { t } from '#lib/i18n/index.js';
	import { showToast } from '#lib/toast.svelte.js';

	/** A new token or link: shown this once, so with a Copy button, and the page asks before it is lost. */
	let {
		title,
		value,
		copyLabel,
		copiedText,
		testid,
		oncopied,
		actions
	}: {
		title: string;
		value: string;
		copyLabel: string;
		copiedText: string;
		testid: string;
		oncopied: () => void;
		/** More buttons next to Copy. */
		actions?: Snippet;
	} = $props();

	async function copy() {
		try {
			await navigator.clipboard.writeText(value);
			oncopied();
			showToast(copiedText);
		} catch {
			// Clipboard blocked: the text stays visible and selectable.
			showToast(t('common.copyFailed'), 'error');
		}
	}
</script>

<Alert color="green" class="mb-4">
	<p class="font-bold mb-2">{title}</p>
	<code class="token-value break-all font-mono text-sm select-all" data-testid={testid}>{value}</code>
	<div class="flex gap-2 flex-wrap mt-3">
		<Button size="sm" color="light" onclick={copy}>{copyLabel}</Button>
		{@render actions?.()}
	</div>
</Alert>
