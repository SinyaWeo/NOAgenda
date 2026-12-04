<script lang="ts">
	import { t } from '#lib/i18n/index.js';
	import { Dropdown, DropdownItem } from 'flowbite-svelte';
	import {
		CheckCircleOutline,
		ClipboardListOutline,
		FolderOutline,
		PlusOutline
	} from 'flowbite-svelte-icons';
</script>

<button
	type="button"
	id="quick-add-btn"
	class="w-7 h-7 pointer-coarse:w-10 pointer-coarse:h-10 rounded-full bg-primary-600 text-white border-0 cursor-pointer flex items-center justify-content-center hover:opacity-85 transition-opacity"
	title={t('layout.quickAdd.title')}
	aria-label={t('layout.quickAdd.label')}
>
	<PlusOutline class="w-4 h-4 m-auto" />
</button>
<Dropdown triggeredBy="#quick-add-btn" placement="bottom-end">
	<DropdownItem href="/tasks/create">
		<CheckCircleOutline class="w-4 h-4 mr-2" />{t('layout.quickAdd.task')}
	</DropdownItem>
	<DropdownItem href="/projects/new">
		<FolderOutline class="w-4 h-4 mr-2" />{t('layout.quickAdd.project')}
	</DropdownItem>
	<DropdownItem href="/templates">
		<ClipboardListOutline class="w-4 h-4 mr-2" />{t('layout.quickAdd.template')}
	</DropdownItem>
</Dropdown>
