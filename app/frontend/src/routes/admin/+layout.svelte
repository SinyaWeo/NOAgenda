<script lang="ts">
	import { authSession } from '#lib/auth.svelte.js';
	import { demoMode } from '#lib/appConfig.svelte.js';
	import { Alert } from 'flowbite-svelte';
	import { goto } from '$app/navigation';
	import { t } from '#lib/i18n/index.js';

	let { children } = $props();

	// Fail closed: admin pages are not rendered at all until the signed-in user is confirmed
	// to be an admin. (The API enforces the role too; this just avoids showing the UI.)
	const allowed = $derived(authSession.status === 'authenticated' && authSession.user?.role === 'admin');

	$effect(() => {
		if (authSession.status === 'authenticated' && authSession.user?.role !== 'admin') {
			goto('/dashboard', { replace: true });
		}
	});
</script>

{#if allowed}
	{#if demoMode.current}<Alert color="yellow" class="mb-4" data-testid="admin-demo">
			{t('admin.demo')}
		</Alert>{/if}
	{@render children?.()}
{:else}
	<p class="text-gray-500 dark:text-gray-400" role="status">{t('admin.checking')}</p>
{/if}
