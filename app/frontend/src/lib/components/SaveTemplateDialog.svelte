<script lang="ts">
	import { Alert, Button, Input, Label, Textarea } from 'flowbite-svelte';
	import Modal from '#lib/components/Modal.svelte';
	import { apiPostAuth } from '#lib/api.js';
	import { errMessage } from '#lib/errors.js';
	import { t } from '#lib/i18n/index.js';
	import { showToast } from '#lib/toast.svelte.js';
	import type { TemplateSummary } from '#lib/types-misc.js';

	interface Props {
		/** The project or task to save; the dialog is open while it is set. */
		source: { id: number; name: string } | null;
		onclose: () => void;
	}
	let { source, onclose }: Props = $props();

	// Each opening starts from the source's name (deriveds can be overwritten by the inputs).
	let name = $derived(source?.name ?? '');
	// Reads `source` only so that it is emptied again for each new source.
	let description = $derived(source ? '' : '');
	let busy = $state(false);
	let error = $state('');

	function close() {
		if (busy) return;
		error = '';
		onclose();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!source) return;
		busy = true;
		error = '';
		try {
			await apiPostAuth<TemplateSummary>('/templates', {
				nodeId: source.id,
				name: name.trim(),
				...(description.trim() ? { description: description.trim() } : {})
			});
			showToast(t('templates.save.saved'), 'success');
			busy = false;
			close();
		} catch (e: unknown) {
			error = errMessage(e, t('templates.save.failed'));
		} finally {
			busy = false;
		}
	}
</script>

<Modal
	title={t('templates.save.title')}
	open={source !== null}
	oncancel={(ev: Event) => {
		ev.preventDefault(); // the parent closes it through `onclose` (and not while saving)
		close();
	}}
	size="md"
	outsideclose
>
	{#if error}
		<Alert color="red">{error}</Alert>
	{/if}
	<form onsubmit={submit} class="flex flex-col gap-3">
		<div>
			<Label for="save-template-name" class="mb-1">{t('templates.save.name')}</Label>
			<Input id="save-template-name" bind:value={name} required maxlength={255} />
		</div>
		<div>
			<Label for="save-template-desc" class="mb-1">{t('templates.save.description')}</Label>
			<Textarea id="save-template-desc" bind:value={description} rows={3} maxlength={5000} />
		</div>
		<p class="text-xs text-gray-500 dark:text-gray-400 m-0">{t('templates.save.included')}</p>
		<p class="text-xs text-gray-500 dark:text-gray-400 m-0">{t('templates.save.notIncluded')}</p>
		<div class="flex justify-end gap-2 mt-1">
			<Button color="light" type="button" onclick={close} disabled={busy}>{t('common.cancel')}</Button>
			<Button type="submit" disabled={busy} data-testid="save-template-submit">
				{busy ? t('templates.save.submitting') : t('templates.save.submit')}
			</Button>
		</div>
	</form>
</Modal>
