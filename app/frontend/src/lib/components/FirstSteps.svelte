<script lang="ts">
	import { t } from '#lib/i18n/index.js';
	import { Card } from 'flowbite-svelte';

	/** Shown on the dashboard until there is a first project, task or idea. */
	const steps = [
		{ href: '/tasks/create', title: 'dashboard.first.task', text: 'dashboard.first.taskText' },
		{ href: '/projects/new', title: 'dashboard.first.project', text: 'dashboard.first.projectText' },
		{ href: '/templates', title: 'dashboard.first.template', text: 'dashboard.first.templateText' },
		{ href: '/user/settings/import', title: 'dashboard.first.import', text: 'dashboard.first.importText' }
	] as const;
</script>

<Card class="max-w-none mb-6" data-testid="first-steps">
	<h2 class="text-base font-semibold text-gray-900 dark:text-white mt-0 mb-1">
		{t('dashboard.first.title')}
	</h2>
	<p class="text-sm text-gray-600 dark:text-gray-300 mt-0 mb-3">{t('dashboard.first.intro')}</p>
	<ul class="list-none p-0 m-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
		{#each steps as step (step.href)}
			<li>
				<a href={step.href} class="font-medium text-primary-700 dark:text-primary-400 hover:underline">
					{t(step.title)}
				</a>
				<p class="text-sm text-gray-500 dark:text-gray-400 mt-0.5 mb-0">{t(step.text)}</p>
			</li>
		{/each}
	</ul>
</Card>
