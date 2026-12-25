<script lang="ts">
	import { t } from '#lib/i18n/index.js';
	import { Checkbox, Label } from 'flowbite-svelte';

	/** "I agree to the Terms and the Privacy Policy", for everybody who gets an account. */
	let { checked = $bindable(false), id }: { checked?: boolean; id: string } = $props();
</script>

{#snippet link(href: string, text: string)}
	<a
		{href}
		target="_blank"
		rel="noopener"
		class="text-primary-700 dark:text-primary-400 underline hover:no-underline"
	>
		{text}
	</a>
{/snippet}

<div class="flex items-start gap-2">
	<Checkbox {id} bind:checked required />
	<Label for={id} class="text-sm font-normal">
		{t('auth.register.agreePrefix')}
		{@render link('/terms', t('auth.register.termsLink'))}
		{t('auth.register.agreeAnd')}
		{@render link('/privacy', t('auth.register.privacyLink'))}.
	</Label>
</div>
