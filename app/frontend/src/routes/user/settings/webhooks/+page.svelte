<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
	import WebhooksPanel from '#lib/components/WebhooksPanel.svelte';
	import { t } from '#lib/i18n/index.js';
</script>

<PageHeader
	title={t('settings.webhooks.title')}
	back={{ href: '/user/settings', label: t('settings.back') }}
	subtitle={t('settings.webhooks.intro')}
/>

<!-- Same width as the dashboard's notes card: full width, half from lg up. -->
<div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
	<div class="min-w-0">
		<WebhooksPanel empty={t('settings.webhooks.empty')} />
	</div>
</div>
