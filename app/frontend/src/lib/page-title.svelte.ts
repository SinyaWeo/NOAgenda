/**
 * The title of the open page, as set by `PageTitle.svelte` (every `PageHeader` has one). The layout writes it to the
 * browser tab, and falls back to the area's name while a page is still loading.
 */
export const pageTitle = $state<{ current: string }>({ current: '' });
