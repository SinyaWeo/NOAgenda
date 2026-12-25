<script lang="ts">
	import { errMessage } from '#lib/errors.js';
	import { showSaved } from '#lib/keep-control.js';
	import { t, fmt, locale, type MessageKey } from '#lib/i18n/index.js';
	import type {
		Attachment,
		Label,
		Project,
		Reminder,
		Task,
		TaskAssignee,
		TaskLabel,
		TaskRelation,
		UserSummary
	} from '#lib/types.js';
	import {
		describeRepeat,
		emptyRepeat,
		formFromTask,
		repeatPayload,
		repeatProblem,
		type RepeatForm
	} from '#lib/repeat.js';
	import {
		dateTimeToIso,
		isSaneDay,
		formatTaskDate,
		isOverdue,
		isoToDateInput,
		isoToTimeInput,
		pastProjectDeadline
	} from '#lib/dates.js';
	import { authSession, userTimeZone } from '#lib/auth.svelte.js';
	import { API_BASE, apiGetAuth } from '#lib/api.js';
	import { showToast } from '#lib/toast.svelte.js';
	import { projectOptions } from '#lib/project-tree.js';
	import RepeatHistory from './RepeatHistory.svelte';
	import ChecklistEditor from './ChecklistEditor.svelte';
	import { confirmDialog } from '#lib/confirm.svelte.js';
	import RepeatFields from './RepeatFields.svelte';
	import InlineText from '#lib/components/InlineText.svelte';
	import EditableValue from '#lib/components/EditableValue.svelte';
	import TaskWorkItems from './TaskWorkItems.svelte';
	import TaskReminderEditor, { type NewReminder } from './TaskReminderEditor.svelte';
	import { EditOutline, PaperClipOutline } from 'flowbite-svelte-icons';
	import { Button, Card, Input, Select } from 'flowbite-svelte';
	import Modal from '#lib/components/Modal.svelte';
	import { labelTitle } from '#lib/labels.js';

	let {
		task,
		taskLabels,
		allLabels,
		assignees,
		assignable,
		onAssign,
		onAddLabel,
		onRemoveLabel,
		onStatus,
		onPercentDone,
		onDefer,
		onUpdate,
		onDescription,
		canWrite,
		subtasks,
		relations,
		onAddSubtask,
		onAddRelation,
		onDeleteRelation,
		reminders,
		onAddReminder,
		onDeleteReminder,
		attachments,
		uploading,
		onDownload,
		onUpload,
		onDeleteAttachment
	}: {
		task: Task;
		taskLabels: TaskLabel[];
		/** The user's own labels (only these can be attached). */
		allLabels: Label[];
		assignees: TaskAssignee[];
		/** Whom the viewer may assign the task to; empty when they cannot. */
		assignable: UserSummary[];
		onAssign: (userId: number) => void;
		onAddLabel: (labelId: number) => void | Promise<void>;
		onRemoveLabel: (labelId: number) => void | Promise<void>;
		onStatus: (status: string) => void;
		onPercentDone: (value: number) => void;
		onDefer: (days: number) => void;
		/** Save some task fields; resolves to false when the save failed. */
		onUpdate: (patch: Record<string, unknown>) => Promise<boolean>;
		/** Save the description; `was` is the text the editing started from. */
		onDescription: (text: string, was: string) => Promise<boolean | { seen: string }>;
		/** The task may be changed here: not by a reader, and not while it is archived. */
		canWrite: boolean;
		subtasks: Task[];
		relations: TaskRelation[];
		onAddSubtask: (title: string) => Promise<boolean>;
		onAddRelation: (relatedTaskId: number, kind: string) => Promise<boolean>;
		onDeleteRelation: (kind: string, relatedTaskId: number, fromId: number) => void;
		reminders: Reminder[];
		onAddReminder: (reminder: NewReminder) => Promise<boolean>;
		onDeleteReminder: (id: number) => void;
		attachments: Attachment[];
		/** Name of the file being uploaded; null: none. */
		uploading: string | null;
		onDownload: (id: number, filename: string) => void;
		onUpload: (e: Event) => void;
		onDeleteAttachment: (attachment: Attachment) => void;
	} = $props();

	const LABEL = 'block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1';

	/** The field whose editor is open (only one at a time); null: all show their value. */
	let editing = $state<
		| 'project'
		| 'status'
		| 'priority'
		| 'startDate'
		| 'dueDate'
		| 'labels'
		| 'assignee'
		| 'reminders'
		| 'attachments'
		| null
	>(null);
	/** A top-level task (personal or directly in a project) can change project; a subtask moves with its parent. */
	const movable = $derived(!task.parent || task.parent.type === 'project');
	const currentProject = $derived(task.parent?.type === 'project' ? task.parent : null);
	/** Projects the task can move to (the user may write there); loaded when the picker opens. */
	let targets = $state<Project[] | null>(null);

	async function openProjectPicker() {
		if (!targets) {
			try {
				const all = await apiGetAuth<Project[]>('/nodes?type=project');
				targets = all.filter((p) => p.access === 'write' || p.access === 'admin');
			} catch (e: unknown) {
				showToast(errMessage(e), 'error');
				return;
			}
		}
		editing = 'project';
	}

	async function moveTo(value: string) {
		const parentId = value ? Number(value) : null;
		if (parentId === (currentProject?.id ?? null)) {
			editing = null;
			return;
		}
		if (await onUpdate({ parentId })) {
			editing = null;
			showToast(t('tasks.details.moved'), 'success');
		}
	}

	let repeatOpen = $state(false);
	let repeatForm = $state<RepeatForm>(emptyRepeat());
	let savingRepeat = $state(false);
	/** Shown once saving was tried, and gone as soon as it is put right. */
	let repeatTried = $state(false);
	const repeatError = $derived(repeatTried ? repeatProblem(repeatForm) : null);

	function openRepeat() {
		editing = null;
		repeatForm = formFromTask(task);
		repeatTried = false;
		repeatOpen = true;
	}

	async function saveRepeat() {
		repeatTried = true;
		if (savingRepeat || repeatProblem(repeatForm)) return;
		savingRepeat = true;
		try {
			if (await onUpdate(repeatPayload(repeatForm))) repeatOpen = false;
		} finally {
			savingRepeat = false;
		}
	}

	const TIME_FLAG = { startDate: 'startHasTime', dueDate: 'dueHasTime' } as const;

	/**
	 * Save a day with an optional "HH:MM" (none: a whole day). The editor stays open so a
	 * time can follow the day; clearing the date closes it.
	 */
	async function saveDate(field: 'startDate' | 'dueDate', day: string, time: string) {
		if (day && !isSaneDay(day)) return;
		const { iso, hasTime } = dateTimeToIso(day, time, userTimeZone());
		if ((await onUpdate({ [field]: iso, [TIME_FLAG[field]]: hasTime })) && !iso) editing = null;
	}

	function defer(days: number) {
		onDefer(days);
		editing = null;
	}

	/** Open the browser's date picker right away where supported (the input stays usable otherwise). */
	function showPicker(node: HTMLInputElement) {
		node.focus();
		try {
			node.showPicker?.();
		} catch {
			/* not allowed outside a user gesture in some browsers: the focused input is enough */
		}
	}

	/** The small editor box that opens under a value. */
	const PANEL_BOX =
		'mt-2 p-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40';
	const PANEL = `${PANEL_BOX} flex flex-col gap-2`;

	const overdue = $derived(isOverdue(task, userTimeZone()));
	/** Due after the project deadline it lives under: allowed, only flagged. */
	const afterDeadline = $derived(pastProjectDeadline(task, userTimeZone()));
	const deadlineText = $derived(
		task.projectDeadline ? formatTaskDate(task.projectDeadline.date, task.projectDeadline.hasTime) : ''
	);

	/** Live value while dragging the slider; null once the change is committed. */
	let dragValue = $state<number | null>(null);
	const progress = $derived(dragValue ?? task.percentDone ?? 0);

	/** Labels the panel offers: built-ins and the user's own, plus any other label already on the task (removable). */
	const labelChoices = $derived([
		...allLabels,
		...taskLabels.flatMap((tl) =>
			tl.label && !allLabels.some((l) => l.id === tl.label!.id) ? [tl.label] : []
		)
	]);
	const onTask = (labelId: number) => taskLabels.some((tl) => tl.label?.id === labelId);

	/** There is somebody else to choose than whoever has it now. */
	const canAssign = $derived(assignable.some((u) => !assignees.some((a) => a.user?.id === u.id)));
	/** The present assignee when they are not among those on offer (they lost access): shown, not to be chosen. */
	const lostAssignee = $derived(
		assignees.find((a) => a.user && !assignable.some((u) => u.id === a.user!.id))?.user
	);
	const assigneeNames = $derived(
		assignees
			.map((a) => {
				const name = a.user?.name || a.user?.username || t('tasks.details.userFallback', { id: a.id });
				return a.canOpen === false ? `${name} (${t('tasks.details.assigneeLost')})` : name;
			})
			.join(', ')
	);

	/**
	 * Switch between a text description and a checklist. The server converts one into the other (lines ⇄ items),
	 * so the user confirms first unless an empty description is all there is.
	 */
	async function setChecklist(on: boolean) {
		if (on === !!task.isChecklist) return;
		// Items may have been added since the task loaded, so going back to text always asks.
		if (!on || task.description?.trim()) {
			const ok = await confirmDialog(
				on ? t('tasks.checklist.confirmToChecklist') : t('tasks.checklist.confirmToText'),
				{ confirmLabel: t('tasks.checklist.switch') }
			);
			if (!ok) return;
		}
		await onUpdate({ isChecklist: on });
	}

	const MODE_BUTTON = 'px-2 py-0.5 text-xs font-medium first:rounded-l-md last:rounded-r-md';
	const modeClass = (active: boolean) =>
		`${MODE_BUTTON} ${
			active
				? 'bg-gray-200 text-gray-900 dark:bg-gray-600 dark:text-white'
				: 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
		}`;

	const repeatSummary = $derived.by(() => {
		void locale.current; // re-runs when the language changes
		return describeRepeat(task);
	});
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') editing = null;
	}}
/>

{#snippet reminderText(rem: Reminder)}
	{#if rem.daysBefore != null && rem.atTime}
		{rem.daysBefore === 0
			? t('tasks.reminders.onDueDay', { time: rem.atTime })
			: t('tasks.reminders.relative', { count: rem.daysBefore, time: rem.atTime })}
		<span class="text-xs text-gray-500 dark:text-gray-400 not-italic">
			· {fmt.dateTime(rem.reminderDate)}
		</span>
	{:else}
		{fmt.dateTime(rem.reminderDate)}
	{/if}
	{#if rem.owner && rem.owner.id !== authSession.user?.id}
		<span class="text-xs text-gray-500 dark:text-gray-400 not-italic">
			· {t('tasks.reminders.of', { name: rem.owner.name || rem.owner.username })}
		</span>
	{/if}
	{#if rem.sentAt}<span class="text-xs font-medium tone-green">· {t('tasks.reminders.sent')}</span>{/if}
{/snippet}

<Card class="mb-4 max-w-none">
	<div class="flex flex-col md:flex-row gap-6">
		<div class="flex-1 min-w-0">
			<div class="mb-4">
				<div class="flex items-center justify-between gap-2 mb-1">
					<p class="{LABEL} mb-0">
						{task.isChecklist ? t('tasks.checklist.title') : t('common.field.description')}
					</p>
					<div
						class="inline-flex border border-gray-200 dark:border-gray-600 rounded-md"
						role="group"
						aria-label={t('tasks.checklist.mode')}
					>
						<button
							type="button"
							class={modeClass(!task.isChecklist)}
							aria-pressed={!task.isChecklist}
							onclick={() => setChecklist(false)}
						>
							{t('tasks.checklist.modeText')}
						</button>
						<button
							type="button"
							class={modeClass(!!task.isChecklist)}
							aria-pressed={!!task.isChecklist}
							onclick={() => setChecklist(true)}
						>
							{t('tasks.checklist.modeChecklist')}
						</button>
					</div>
				</div>
				{#if task.isChecklist}
					<ChecklistEditor taskId={task.id} version={task.updatedAt} onComplete={() => onStatus('done')} />
				{:else}
					<div class="text-sm text-gray-700 dark:text-gray-300">
						<InlineText
							value={task.description ?? ''}
							multiline
							label={t('tasks.details.editDescription')}
							emptyText={t('tasks.details.noDescription')}
							onSave={onDescription}
						/>
					</div>
				{/if}
			</div>

			<div class="mb-4">
				<div class="flex items-center justify-between mb-2">
					<label
						for="task-progress"
						class="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide m-0"
					>
						{t('common.field.progress')}
					</label>
					<span class="text-sm font-medium">{progress}%</span>
				</div>
				<input
					id="task-progress"
					type="range"
					min="0"
					max="100"
					step="10"
					class="progress-slider w-full cursor-pointer"
					style:--pct="{progress}%"
					value={progress}
					oninput={(e) => (dragValue = Number((e.target as HTMLInputElement).value))}
					onchange={(e) => {
						onPercentDone(Number((e.target as HTMLInputElement).value));
						dragValue = null;
					}}
				/>
			</div>

			<TaskWorkItems
				taskId={task.id}
				{subtasks}
				{relations}
				{onAddSubtask}
				{onAddRelation}
				{onDeleteRelation}
				{canWrite}
			/>

			{#if task.repeatAfter}
				<div class="mt-4 pt-4 border-t border-gray-100 dark:border-gray-700">
					<RepeatHistory taskId={task.id} version={task.updatedAt} />
				</div>
			{/if}
		</div>

		<dl
			class="md:w-60 shrink-0 m-0 flex flex-col gap-4 border-t pt-6 md:border-t-0 md:pt-0 md:border-l md:pl-6 border-gray-100 dark:border-gray-700"
		>
			{#if movable}
				<div>
					<dt class={LABEL}>{t('tasks.details.project')}</dt>
					<dd class="m-0">
						{#if editing === 'project'}
							<Select
								placeholder=""
								size="sm"
								autofocus
								value={currentProject ? String(currentProject.id) : ''}
								aria-label={t('tasks.details.project')}
								onchange={(e) => moveTo((e.target as HTMLSelectElement).value)}
								onblur={() => (editing = null)}
							>
								<option value="">{t('tasks.details.noProject')}</option>
								{#if currentProject && !targets?.some((p) => p.id === currentProject.id)}
									<option value={String(currentProject.id)}>
										{currentProject.name ?? currentProject.title}
									</option>
								{/if}
								{#each projectOptions(targets ?? []) as o (o.id)}
									<option value={String(o.id)}>{o.label}</option>
								{/each}
							</Select>
							<p class="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-0">
								{t('tasks.details.projectHint')}
							</p>
						{:else}
							<EditableValue
								class={currentProject ? 'font-semibold' : 'text-gray-500 dark:text-gray-400 italic'}
								title={t('tasks.details.change')}
								onclick={openProjectPicker}
							>
								{currentProject
									? (currentProject.name ?? currentProject.title)
									: t('tasks.details.noProject')}
							</EditableValue>
						{/if}
					</dd>
				</div>
			{/if}
			<div>
				<dt class={LABEL}>{t('common.field.status')}</dt>
				<dd class="m-0">
					{#if editing === 'status'}
						<Select
							placeholder=""
							size="sm"
							autofocus
							value={task.status ?? 'open'}
							aria-label={t('common.field.status')}
							onchange={(e) => {
								onStatus((e.target as HTMLSelectElement).value);
								editing = null;
							}}
							onblur={() => (editing = null)}
						>
							{#each ['open', 'in_progress', 'done'] as st (st)}
								<option value={st}>{t(`common.status.${st}` as MessageKey)}</option>
							{/each}
						</Select>
					{:else}
						<EditableValue
							class="font-semibold"
							data-status={task.status ?? 'open'}
							title={t('tasks.details.change')}
							onclick={() => (editing = 'status')}
						>
							{t(`common.status.${task.status ?? 'open'}` as MessageKey)}
						</EditableValue>
					{/if}
				</dd>
			</div>
			<div>
				<dt class={LABEL}>{t('common.field.priority')}</dt>
				<dd class="m-0">
					{#if editing === 'priority'}
						<Select
							placeholder=""
							size="sm"
							autofocus
							value={String(task.priority ?? 0)}
							aria-label={t('common.field.priority')}
							onchange={async (e) => {
								if (await onUpdate({ priority: Number((e.target as HTMLSelectElement).value) }))
									editing = null;
							}}
							onblur={() => (editing = null)}
						>
							<option value="0">{t('tasks.form.priorityUnset')}</option>
							{#each [1, 2, 3, 4, 5] as p (p)}<option value={String(p)}>
									{t(`common.priority.${p}` as MessageKey)}
								</option>{/each}
						</Select>
					{:else}
						<EditableValue
							class={task.priority ? 'font-semibold' : 'text-gray-500 dark:text-gray-400 italic'}
							data-priority={task.priority || undefined}
							title={t('tasks.details.change')}
							onclick={() => (editing = 'priority')}
						>
							{task.priority ? t(`common.priority.${task.priority}` as MessageKey) : t('views.notSet')}
						</EditableValue>
					{/if}
				</dd>
			</div>
			{#each [{ field: 'startDate', label: 'tasks.details.startDate' }, { field: 'dueDate', label: 'tasks.details.dueDate' }] as const as d (d.field)}
				{const value = $derived(task[d.field])}
				{const hasTime = $derived(!!task[TIME_FLAG[d.field]])}
				{const late = $derived(d.field === 'dueDate' && overdue)}
				<div>
					<dt class={LABEL}>{t(d.label)}</dt>
					<dd class="m-0">
						<EditableValue
							class={late
								? 'font-semibold'
								: value
									? 'text-gray-900 dark:text-white'
									: 'text-gray-500 dark:text-gray-400 italic'}
							data-status={late ? 'overdue' : undefined}
							title={t('tasks.details.change')}
							aria-expanded={editing === d.field}
							onclick={() => (editing = editing === d.field ? null : d.field)}
						>
							{value ? formatTaskDate(value, hasTime) : t('views.notSet')}
							{#if late}· {t('tasks.details.overdue')}{/if}
						</EditableValue>
						{#if d.field === 'dueDate' && afterDeadline}
							<p class="text-xs font-medium tone-yellow m-0 mt-1">
								{t('tasks.details.afterProjectDeadline', { date: deadlineText })}
							</p>
						{/if}
						{#if editing === d.field}
							<div
								class="mt-2 p-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 flex flex-col gap-2"
							>
								<div class="flex gap-2">
									<Input
										type="date"
										size="sm"
										value={isoToDateInput(value, hasTime, userTimeZone())}
										aria-label={t(d.label)}
										onchange={(e) =>
											saveDate(
												d.field,
												(e.target as HTMLInputElement).value,
												hasTime ? isoToTimeInput(value, userTimeZone()) : ''
											)}
										{@attach showPicker}
									/>
									<Input
										type="time"
										size="sm"
										class="w-32 shrink-0"
										value={hasTime ? isoToTimeInput(value, userTimeZone()) : ''}
										disabled={!value}
										aria-label={t('tasks.details.time')}
										title={value ? t('tasks.details.timeHint') : t('tasks.details.timeNeedsDate')}
										onchange={(e) =>
											saveDate(
												d.field,
												isoToDateInput(value, hasTime, userTimeZone()),
												(e.target as HTMLInputElement).value
											)}
									/>
								</div>
								{#if d.field === 'dueDate' && value}
									<div class="flex items-center gap-1 flex-wrap">
										<span class="text-xs text-gray-500 dark:text-gray-400">
											{t('tasks.details.deferLabel')}
										</span>
										<Button size="xs" color="light" onclick={() => defer(1)}>
											{t('tasks.details.defer1')}
										</Button>
										<Button size="xs" color="light" onclick={() => defer(3)}>
											{t('tasks.details.defer3')}
										</Button>
										<Button size="xs" color="light" onclick={() => defer(7)}>
											{t('tasks.details.defer7')}
										</Button>
									</div>
								{/if}
								<div class="flex gap-2">
									{#if hasTime}
										<Button
											size="xs"
											color="light"
											onclick={() => saveDate(d.field, isoToDateInput(value, hasTime, userTimeZone()), '')}
										>
											{t('tasks.details.removeTime')}
										</Button>
									{/if}
									{#if value}
										<Button size="xs" color="light" onclick={() => saveDate(d.field, '', '')}>
											{t('common.clear')}
										</Button>
									{/if}
									<Button size="xs" color="light" onclick={() => (editing = null)}>
										{t('common.close')}
									</Button>
								</div>
							</div>
						{/if}
					</dd>
				</div>
			{/each}
			<div>
				<dt class={LABEL}>{t('tasks.details.labels')}</dt>
				<dd class="m-0">
					<EditableValue
						class={taskLabels.length
							? 'text-gray-900 dark:text-white'
							: 'text-gray-500 dark:text-gray-400 italic'}
						title={t('tasks.details.change')}
						aria-expanded={editing === 'labels'}
						contentClass="flex flex-wrap gap-x-3 gap-y-1"
						pencilInside
						onclick={() => (editing = editing === 'labels' ? null : 'labels')}
					>
						{#each taskLabels as tl (tl.id)}
							<span class="inline-flex items-center gap-1.5">
								<span class="color-dot" style="--dot-color:{tl.label?.color ?? '#6366f1'}"></span>
								{tl.label ? labelTitle(tl.label) : t('tasks.details.labelFallback', { id: tl.id })}
							</span>
						{:else}
							{t('common.none')}
						{/each}
					</EditableValue>
					{#if editing === 'labels'}
						<div class={PANEL}>
							{#if labelChoices.length}
								<ul class="m-0 p-0 list-none flex flex-col gap-1.5 max-h-60 overflow-y-auto">
									{#each labelChoices as l (l.id)}
										<li>
											<label class="flex items-center gap-2 text-sm cursor-pointer">
												<input
													type="checkbox"
													class="rounded"
													checked={onTask(l.id)}
													onchange={(e) =>
														showSaved(
															e.currentTarget,
															e.currentTarget.checked ? onAddLabel(l.id) : onRemoveLabel(l.id),
															() => onTask(l.id)
														)}
												/>
												<span class="color-dot" style="--dot-color:{l.color ?? '#6366f1'}"></span>
												<span class="min-w-0 break-words">{labelTitle(l)}</span>
											</label>
										</li>
									{/each}
								</ul>
							{:else}
								<p class="m-0 text-xs text-gray-500 dark:text-gray-400">
									{t('tasks.details.noLabelsYet')}
									<a
										href="/labels"
										class="text-primary-700 dark:text-primary-400 underline hover:no-underline"
									>
										{t('tasks.details.createLabels')}
									</a>
								</p>
							{/if}
							<div>
								<Button size="xs" color="light" onclick={() => (editing = null)}>
									{t('common.close')}
								</Button>
							</div>
						</div>
					{/if}
				</dd>
			</div>
			{#if canAssign || assignees.length}
				<div>
					<dt class={LABEL}>{t('tasks.details.assignee')}</dt>
					<dd class="m-0">
						{#if editing === 'assignee'}
							<Select
								placeholder=""
								size="sm"
								autofocus
								value={assignees[0]?.user?.id ?? ''}
								aria-label={t('tasks.details.assignee')}
								onchange={(e) => {
									onAssign(Number((e.target as HTMLSelectElement).value));
									editing = null;
								}}
								onblur={() => (editing = null)}
							>
								{#if !assignees.length}<option value="" disabled>
										{t('tasks.details.unassigned')}
									</option>{/if}
								{#if lostAssignee}<option value={lostAssignee.id} disabled>
										{lostAssignee.name || lostAssignee.username}
									</option>{/if}
								{#each assignable as u (u.id)}<option value={u.id}>{u.name || u.username}</option>{/each}
							</Select>
						{:else if canAssign}
							<EditableValue
								class={assignees.length
									? 'text-gray-900 dark:text-white'
									: 'text-gray-500 dark:text-gray-400 italic'}
								title={t('tasks.details.change')}
								onclick={() => (editing = 'assignee')}
							>
								{assigneeNames || t('tasks.details.unassigned')}
							</EditableValue>
						{:else}
							<span class="text-sm text-gray-900 dark:text-white">{assigneeNames}</span>
						{/if}
					</dd>
				</div>
			{/if}
			<div>
				<dt class={LABEL}>{t('tasks.repeat.summaryLabel')}</dt>
				<dd class="m-0">
					<EditableValue
						class={repeatSummary
							? 'text-gray-900 dark:text-white'
							: 'text-gray-500 dark:text-gray-400 italic'}
						title={t('tasks.details.editRepeat')}
						onclick={openRepeat}
					>
						{repeatSummary || t('tasks.repeat.kind.none')}
					</EditableValue>
					{#if repeatSummary && task.projectDeadline}
						<p class="text-xs text-gray-500 dark:text-gray-400 m-0 mt-1">
							{t('tasks.repeat.untilProjectDeadline', { date: deadlineText })}
						</p>
					{/if}
				</dd>
			</div>
			<div>
				<dt class={LABEL}>{t('tasks.reminders.title')}</dt>
				<dd class="m-0">
					<EditableValue
						class={reminders.length
							? 'text-gray-900 dark:text-white'
							: 'text-gray-500 dark:text-gray-400 italic'}
						title={t('tasks.details.change')}
						aria-expanded={editing === 'reminders'}
						contentClass="flex flex-col gap-1"
						onclick={() => (editing = editing === 'reminders' ? null : 'reminders')}
					>
						{#each reminders as rem (rem.id)}
							<span class="block">{@render reminderText(rem)}</span>
						{:else}
							{t('common.none')}
						{/each}
					</EditableValue>
					{#if editing === 'reminders'}
						<div class={PANEL}>
							<TaskReminderEditor
								{reminders}
								hasDueDate={!!task.dueDate}
								describe={reminderText}
								onAdd={onAddReminder}
								onDelete={onDeleteReminder}
							/>
							<div>
								<Button size="xs" color="light" onclick={() => (editing = null)}>
									{t('common.close')}
								</Button>
							</div>
						</div>
					{/if}
				</dd>
			</div>
			<div>
				<dt class="{LABEL} flex items-center gap-1">
					{t('tasks.attachments.title')}
					<!-- With no attachments the "None" value below carries the pencil. -->
					{#if attachments.length}<button
							type="button"
							class="p-0.5 rounded bg-transparent border-0 cursor-pointer text-gray-500 hover:text-primary-600 dark:text-gray-400 dark:hover:text-primary-400"
							aria-label={t('tasks.attachments.edit')}
							title={t('tasks.attachments.edit')}
							aria-expanded={editing === 'attachments'}
							onclick={() => (editing = editing === 'attachments' ? null : 'attachments')}
						>
							<EditOutline class="w-3.5 h-3.5" />
						</button>{/if}
				</dt>
				<dd class="m-0">
					{#if attachments.length}
						<ul class="m-0 p-0 list-none flex flex-col gap-1">
							{#each attachments as att (att.id)}
								<li class="flex items-start gap-1.5 text-sm">
									<PaperClipOutline class="w-4 h-4 mt-0.5 text-gray-500 dark:text-gray-400 shrink-0" />
									<!-- A link, not a button: it stays usable on a read-only (archived) task, whose controls are disabled. -->
									<a
										href="{API_BASE}/attachments/{att.id}/download"
										download={att.filename}
										class="min-w-0 break-all text-primary-700 dark:text-primary-400 hover:underline"
										onclick={(e) => {
											e.preventDefault(); // the file needs the session token: fetched and saved by onDownload
											onDownload(att.id, att.filename);
										}}
									>
										{att.filename}
									</a>
									{#if editing === 'attachments'}
										<button
											type="button"
											class="ml-auto shrink-0 bg-transparent border-0 p-0 leading-none cursor-pointer text-gray-500 dark:text-gray-400 hover:text-red-600"
											aria-label={t('tasks.attachments.remove', { name: att.filename })}
											title={t('tasks.attachments.remove', { name: att.filename })}
											onclick={() => onDeleteAttachment(att)}
										>
											✕
										</button>
									{/if}
								</li>
							{/each}
						</ul>
					{:else}
						<!-- With no attachments this is the way in, so it carries the same name as the pencil above. -->
						<EditableValue
							class="text-gray-500 dark:text-gray-400 italic"
							title={t('tasks.attachments.edit')}
							aria-label="{t('common.none')}: {t('tasks.attachments.edit')}"
							aria-expanded={editing === 'attachments'}
							onclick={() => (editing = editing === 'attachments' ? null : 'attachments')}
						>
							{t('common.none')}
						</EditableValue>
					{/if}
					{#if editing === 'attachments'}
						<div class="{PANEL_BOX} flex flex-wrap items-center gap-2">
							<label
								class="inline-flex items-center gap-2 cursor-pointer has-disabled:cursor-default has-disabled:opacity-50 px-3 py-1.5 text-xs font-medium border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors"
							>
								{t('tasks.attachments.upload')}
								<input type="file" onchange={onUpload} disabled={uploading !== null} class="sr-only" />
							</label>
							<Button size="xs" color="light" onclick={() => (editing = null)}>
								{t('common.close')}
							</Button>
						</div>
					{/if}
					<p
						role="status"
						class="m-0 text-xs text-gray-500 dark:text-gray-400 break-words"
						data-testid="uploading"
					>
						{#if uploading !== null}{t('tasks.attachments.uploading', { name: uploading })}{/if}
					</p>
				</dd>
			</div>
		</dl>
	</div>
</Card>

<Modal title={t('tasks.details.editRepeat')} bind:open={repeatOpen} size="md">
	<RepeatFields bind:form={repeatForm} />
	{#if repeatError}<p class="text-sm text-red-700 dark:text-red-400 m-0" role="alert">{repeatError}</p>{/if}
	{#snippet footer()}
		<Button onclick={saveRepeat} disabled={savingRepeat}>
			{savingRepeat ? t('common.saving') : t('common.save')}
		</Button>
		<Button color="light" onclick={() => (repeatOpen = false)}>{t('common.cancel')}</Button>
	{/snippet}
</Modal>
