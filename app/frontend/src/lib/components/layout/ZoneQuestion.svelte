<script lang="ts">
	import { apiPostAuth } from '#lib/api.js';
	import { appConfigLoaded, demoMode } from '#lib/appConfig.svelte.js';
	import { patchCurrentUser } from '#lib/auth.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import { network } from '#lib/network.svelte.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { User } from '#lib/types.js';
	import { keepUtc, zoneToOffer } from '#lib/zone-question.js';
	import { Button } from 'flowbite-svelte';

	/** Asks once whether an account that counts its days in UTC should use this browser's time zone. */
	let { user }: { user: User } = $props();

	let answered = $state(false);
	let saving = $state(false);
	const zone = $derived(
		answered || !appConfigLoaded.current || demoMode.current || !network.online ? null : zoneToOffer(user)
	);

	async function use(timezone: string) {
		saving = true;
		try {
			await apiPostAuth('/user/settings/general', { timezone });
			patchCurrentUser({ timezone });
			// Lists and counts of today were worked out for the old day.
			showToast(t('layout.zone.changed', { zone: timezone }), 'success', 10_000, {
				label: t('offline.reload'),
				run: () => window.location.reload()
			});
		} catch (e: unknown) {
			showToast(errMessage(e), 'error');
		} finally {
			saving = false;
		}
	}

	function keep() {
		keepUtc(user.id);
		answered = true;
	}
</script>

{#if zone}
	<section
		class="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-3 md:px-5 py-2 text-sm flex flex-wrap items-center gap-x-4 gap-y-2 text-gray-800 dark:text-gray-200"
		aria-label={t('layout.zone.title')}
		data-testid="zone-question"
	>
		<p class="m-0">{t('layout.zone.question', { zone })}</p>
		<div class="flex gap-2">
			<Button size="xs" disabled={saving} onclick={() => use(zone)}>{t('layout.zone.use', { zone })}</Button>
			<Button size="xs" color="light" disabled={saving} onclick={keep}>{t('layout.zone.keep')}</Button>
		</div>
	</section>
{/if}
