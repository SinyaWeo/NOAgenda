<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import WebhooksPanel from '#lib/components/WebhooksPanel.svelte';
	import { page } from '$app/state';
	import { t } from '#lib/i18n/index.js';
</script>

<PageHeader
	title={t('projects.webhooks.title')}
	back={{ href: `/projects/${page.params.id}/edit`, label: t('common.back') }}
/>
<div class="max-w-2xl">
	<WebhooksPanel projectId={Number(page.params.id)} empty={t('projects.webhooks.empty')} />
</div>
