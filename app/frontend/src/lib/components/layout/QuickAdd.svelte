<script lang="ts">
	import Menu from '#lib/components/Menu.svelte';
	import MenuItem from '#lib/components/MenuItem.svelte';
	import { t } from '#lib/i18n/index.js';
	import {
		CheckCircleOutline,
		ClipboardListOutline,
		FolderOutline,
		PlusOutline
	} from 'flowbite-svelte-icons';
</script>

<Menu
	id="quick-add-btn"
	label={t('layout.quickAdd.label')}
	title={t('layout.quickAdd.title')}
	buttonClass="w-7 h-7 pointer-coarse:w-10 pointer-coarse:h-10 rounded-full bg-primary-700 text-white border-0 cursor-pointer flex items-center justify-content-center hover:opacity-85 transition-opacity"
>
	{#snippet button()}<PlusOutline class="w-4 h-4 m-auto" />{/snippet}
	<MenuItem href="/tasks/create" class="flex items-center">
		<CheckCircleOutline class="w-4 h-4 mr-2" />{t('layout.quickAdd.task')}
	</MenuItem>
	<MenuItem href="/projects/new" class="flex items-center">
		<FolderOutline class="w-4 h-4 mr-2" />{t('layout.quickAdd.project')}
	</MenuItem>
	<MenuItem href="/templates" class="flex items-center">
		<ClipboardListOutline class="w-4 h-4 mr-2" />{t('layout.quickAdd.template')}
	</MenuItem>
</Menu>
