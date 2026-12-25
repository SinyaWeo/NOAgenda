import type { MessageKey } from '#lib/i18n/index.js';
import type { RelationKind } from '#lib/types.js';

/** The kinds offered for a new relation. `subtask` is only shown where it exists: a real subtask is made under its parent. */
export const RELATION_KINDS: RelationKind[] = [
	'related',
	'blocks',
	'blocked_by',
	'duplicate_of',
	'duplicated_by'
];

/** The same relation told from its other end; `subtask` has no such name. */
export const INVERSE_KIND: Partial<Record<RelationKind, RelationKind>> = {
	related: 'related',
	blocks: 'blocked_by',
	blocked_by: 'blocks',
	duplicate_of: 'duplicated_by',
	duplicated_by: 'duplicate_of'
};

/** Message key for the option label of a relation kind in the "add relation" select. */
export function relationKindKey(kind: RelationKind): MessageKey {
	return `tasks.relationKind.${kind}` as MessageKey;
}

/** How a relation reads from the point of view of the task being viewed (a message key: translate it with t). */
const OUTGOING: Record<RelationKind, MessageKey> = {
	related: 'tasks.relation.related',
	subtask: 'tasks.relation.subtaskOf',
	blocks: 'tasks.relation.blocks',
	blocked_by: 'tasks.relation.blockedBy',
	duplicate_of: 'tasks.relation.duplicateOf',
	duplicated_by: 'tasks.relation.duplicatedBy'
};
const INCOMING: Record<RelationKind, MessageKey> = {
	related: 'tasks.relation.related',
	subtask: 'tasks.relation.parentOf',
	blocks: 'tasks.relation.blockedBy',
	blocked_by: 'tasks.relation.blocks',
	duplicate_of: 'tasks.relation.duplicatedBy',
	duplicated_by: 'tasks.relation.duplicateOf'
};

export function relationLabel(kind: RelationKind, incoming: boolean): MessageKey {
	return (incoming ? INCOMING : OUTGOING)[kind] ?? 'tasks.relation.related';
}

/** Items a relation can point to, in groups (a group without a label is shown without a heading). */
export interface RelationCandidateGroup {
	key: string | number;
	label: string | null;
	options: { id: number; label: string }[];
}

/** The kinds two projects can be related by: no `subtask`, projects nest through their parent. */
export const PROJECT_RELATION_KINDS: RelationKind[] = [
	'related',
	'blocks',
	'blocked_by',
	'duplicate_of',
	'duplicated_by'
];

const PROJECT_OUTGOING: Partial<Record<RelationKind, MessageKey>> = {
	related: 'projects.relation.related',
	blocks: 'projects.relation.blocks',
	blocked_by: 'projects.relation.blockedBy',
	duplicate_of: 'projects.relation.duplicateOf',
	duplicated_by: 'projects.relation.duplicatedBy'
};
const PROJECT_INCOMING: Partial<Record<RelationKind, MessageKey>> = {
	related: 'projects.relation.related',
	blocks: 'projects.relation.blockedBy',
	blocked_by: 'projects.relation.blocks',
	duplicate_of: 'projects.relation.duplicatedBy',
	duplicated_by: 'projects.relation.duplicateOf'
};

/** How a relation reads from the point of view of the project being viewed. */
export function projectRelationLabel(kind: RelationKind, incoming: boolean): MessageKey {
	return (incoming ? PROJECT_INCOMING : PROJECT_OUTGOING)[kind] ?? 'projects.relation.related';
}

/** A future cycle of a repeating task, from GET /tasks/occurrences. Read-only: the task row holds only its current cycle. */
export interface TaskOccurrence {
	taskId: number;
	title: string | null;
	dueDate: string;
	/** The repeating task's due date has a time of day (each cycle keeps it). */
	dueHasTime: boolean;
	startHasTime: boolean;
	startDate: string | null;
	status: 'open' | 'in_progress' | 'done' | null;
	priority: number | null;
	projectId: number | null;
	/** For a subtask: the title of the task it is part of. */
	parentTitle?: string | null;
}
