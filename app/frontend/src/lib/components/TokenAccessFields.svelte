<script lang="ts">
	import { Button, Checkbox, Input, Label, Radio, Select } from 'flowbite-svelte';
	import { t } from '#lib/i18n/index.js';
	import { projectOptions } from '#lib/project-tree.js';
	import { canLeak, changeLimitValue, MAX_CHANGE_LIMIT, type TokenAccessForm } from '#lib/token-access.js';
	import { APPROVAL_KINDS, TOKEN_SCOPES, type ApprovalKind, type TokenProjectOption } from '#lib/types.js';

	/** What an API token may do: one permission everywhere, or chosen projects with a permission for each. */
	let {
		access = $bindable(),
		options
	}: {
		access: TokenAccessForm;
		/** The projects that can be chosen. */
		options: TokenProjectOption[];
	} = $props();

	const uid = $props.id();
	const scopes = $derived(
		TOKEN_SCOPES.map((value) => ({ value, name: t(`settings.tokens.scope.${value}`) }))
	);
	const scopesOrNone = $derived([{ value: '', name: t('settings.tokens.scope.none') }, ...scopes]);
	// Ideas cannot be archived.
	const ideaScopes = $derived(scopesOrNone.filter((s) => s.value !== 'archive'));
	const chosen = $derived(new Set(access.projects.map((p) => p.projectId)));
	const shared = $derived(new Set(options.filter((o) => o.shared).map((o) => o.id)));
	const free = $derived(
		projectOptions(options)
			.filter((o) => !chosen.has(o.id))
			.map((o) => ({
				value: o.id,
				name: shared.has(o.id) ? t('settings.tokens.sharedOption', { name: o.label }) : o.label
			}))
	);
	let picked = $state<number | ''>('');
	const badLimit = $derived(changeLimitValue(access.changeLimit) === undefined);

	function addProject() {
		const option = options.find((o) => o.id === picked);
		if (option)
			access.projects.push({ projectId: option.id, name: option.name, scope: 'read', comment: false });
		picked = '';
	}

	function toggleApproval(kind: ApprovalKind, on: boolean) {
		const rest = access.approvalKinds.filter((k) => k !== kind);
		access.approvalKinds = on ? [...rest, kind] : rest;
	}

	function removeProject(id: number) {
		access.projects = access.projects.filter((p) => p.projectId !== id);
	}
</script>

<fieldset class="space-y-3">
	<legend class="text-sm font-medium text-gray-900 dark:text-white mb-2">{t('settings.tokens.reach')}</legend>
	<div class="flex flex-wrap gap-x-6 gap-y-2">
		<Radio name="{uid}-reach" value={false} bind:group={access.limited}>
			{t('settings.tokens.reachAll')}
		</Radio>
		<Radio name="{uid}-reach" value={true} bind:group={access.limited}>
			{t('settings.tokens.reachChosen')}
		</Radio>
	</div>

	{#if !access.limited}
		<div>
			<Label for="{uid}-scope" class="mb-1">{t('settings.tokens.access')}</Label>
			<Select
				placeholder=""
				id="{uid}-scope"
				class="max-w-xs"
				bind:value={access.scope}
				aria-describedby="{uid}-hint"
				items={scopes}
			/>
		</div>
		<p
			id="{uid}-hint"
			aria-live="polite"
			data-testid="token-scope-hint"
			class="text-sm text-gray-700 dark:text-gray-300 mb-0"
		>
			{t(`settings.tokens.scopeHint.${access.scope}`)}
		</p>
	{:else}
		<ul class="divide-y divide-gray-100 dark:divide-gray-700" data-testid="token-projects">
			{#each access.projects as project (project.projectId)}
				{const name = $derived(project.name ?? t('settings.tokens.projectGone'))}
				<li class="flex flex-wrap items-center gap-3 py-2">
					<span class="flex-1 min-w-40 text-sm text-gray-900 dark:text-white break-words">
						{name}
						{#if shared.has(project.projectId)}
							<span class="text-xs font-medium tone-yellow">{t('settings.tokens.shared')}</span>
						{/if}
					</span>
					<Select
						placeholder=""
						class="w-44"
						bind:value={project.scope}
						aria-label={t('settings.tokens.accessTo', { name })}
						items={scopes}
					/>
					<Checkbox bind:checked={project.comment} aria-label={t('settings.tokens.commentIn', { name })}>
						{t('settings.tokens.comment')}
					</Checkbox>
					<Button
						size="xs"
						color="alternative"
						aria-label={t('settings.tokens.removeProject', { name })}
						onclick={() => removeProject(project.projectId)}
					>
						{t('common.remove')}
					</Button>
				</li>
			{/each}
			<li class="flex flex-wrap items-end gap-3 py-2">
				<div class="flex-1 min-w-40">
					<Label for="{uid}-project" class="mb-1">{t('settings.tokens.addProject')}</Label>
					<Select
						id="{uid}-project"
						placeholder={t('settings.tokens.pickProject')}
						bind:value={picked}
						onchange={addProject}
						disabled={!free.length}
						items={free}
					/>
				</div>
			</li>
			<li class="flex flex-wrap items-center gap-3 py-2">
				<span class="flex-1 min-w-40 text-sm text-gray-900 dark:text-white">
					{t('settings.tokens.personal')}
				</span>
				<Select
					placeholder=""
					class="w-44"
					bind:value={access.personal.scope}
					aria-label={t('settings.tokens.accessTo', { name: t('settings.tokens.personal') })}
					items={scopesOrNone}
				/>
				<Checkbox
					bind:checked={access.personal.comment}
					disabled={!access.personal.scope}
					aria-label={t('settings.tokens.commentIn', { name: t('settings.tokens.personal') })}
				>
					{t('settings.tokens.comment')}
				</Checkbox>
			</li>
			<li class="flex flex-wrap items-center gap-3 py-2">
				<span class="flex-1 min-w-40 text-sm text-gray-900 dark:text-white">
					{t('settings.tokens.ideas')}
				</span>
				<Select
					placeholder=""
					class="w-44"
					bind:value={access.ideas}
					aria-label={t('settings.tokens.accessTo', { name: t('settings.tokens.ideas') })}
					items={ideaScopes}
				/>
			</li>
		</ul>
		<p class="text-xs text-gray-500 dark:text-gray-400 mb-0">{t('settings.tokens.limitedHint')}</p>
		{#if canLeak(access, options)}
			<p role="status" data-testid="token-leak-warning" class="text-sm font-medium tone-yellow mb-0">
				{t('settings.tokens.leakWarning')}
			</p>
		{/if}
	{/if}

	<div>
		<Label for="{uid}-limit" class="mb-1">{t('settings.tokens.changeLimit')}</Label>
		<Input
			id="{uid}-limit"
			type="number"
			class="max-w-xs"
			min={0}
			max={MAX_CHANGE_LIMIT}
			step={1}
			bind:value={access.changeLimit}
			placeholder={t('settings.tokens.changeLimitDefault')}
			aria-describedby="{uid}-limit-hint"
			aria-invalid={badLimit}
		/>
		<p
			id="{uid}-limit-hint"
			class="text-xs mt-1 mb-0 {badLimit ? 'tone-red' : 'text-gray-500 dark:text-gray-400'}"
		>
			{t(badLimit ? 'settings.tokens.changeLimitInvalid' : 'settings.tokens.changeLimitHint', {
				max: MAX_CHANGE_LIMIT
			})}
		</p>
	</div>

	<fieldset aria-describedby="{uid}-approval-hint">
		<legend class="text-sm font-medium text-gray-900 dark:text-white mb-1">
			{t('settings.tokens.approvals')}
		</legend>
		<p id="{uid}-approval-hint" class="text-xs text-gray-500 dark:text-gray-400 mt-0 mb-2">
			{t('settings.tokens.approvalsHint')}
		</p>
		<div class="space-y-1">
			{#each APPROVAL_KINDS as kind (kind)}
				<Checkbox
					checked={access.approvalKinds.includes(kind)}
					onchange={(e) => toggleApproval(kind, e.currentTarget.checked)}
				>
					{t(`settings.tokens.approval.${kind}`)}
				</Checkbox>
			{/each}
		</div>
	</fieldset>
</fieldset>
