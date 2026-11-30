<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { Alert, Card } from 'flowbite-svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import CaptureCard from '#lib/components/CaptureCard.svelte';
	import InboxList from '#lib/components/InboxList.svelte';
	import { apiGetAuth } from '#lib/api.js';
	import { getCurrentUser } from '#lib/auth.svelte.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import type { Label, Project } from '#lib/types.js';

	let projects = $state<Project[]>([]);
	let labels = $state<Label[]>([]);
	let ready = $state(false);
	let error = $state('');
	let inbox = $state<ReturnType<typeof InboxList> | undefined>();

	onMount(async () => {
		if (!(await getCurrentUser())) {
			goto('/user/login');
			return;
		}
		try {
			[projects, labels] = await Promise.all([
				apiGetAuth<Project[]>('/projects'),
				apiGetAuth<Label[]>('/labels')
			]);
		} catch (e: unknown) {
			error = errMessage(e);
		}
		ready = true;
	});
</script>

<PageHeader title={t('inbox.title')} subtitle={t('inbox.subtitle')} />
{#if error}<Alert color="red" class="mb-4">{error}</Alert>{/if}

{#if ready}
	<div class="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
		<Card class="max-w-none">
			<InboxList bind:this={inbox} {projects} />
		</Card>
		<CaptureCard {projects} {labels} onadded={() => inbox?.reload()} />
	</div>
{:else}
	<p class="text-gray-500 dark:text-gray-400">{t('common.loading')}</p>
{/if}
