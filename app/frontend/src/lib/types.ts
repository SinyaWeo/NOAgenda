export type UserRole = 'user' | 'admin';

export interface User {
	id: number;
	username: string;
	email: string;
	name?: string;
	role: UserRole;
	language?: string;
	timezone?: string;
	theme?: string;
	avatarUrl?: string;
	isEmailConfirmed: boolean;
	isLocked?: boolean;
	/** Set when an admin created the account and sent it an activation invite. */
	invitedAt?: string | null;
	/** Until when a new account waits for its address to be confirmed; null once it is in use. */
	confirmBy?: string | null;
	isDeletionRequested: boolean;
	deletionScheduledAt?: string;
	/** When two-factor authentication was switched on; null/absent = off. */
	totpEnabledAt?: string | null;
	/** `/users/me` only: the account must set up 2FA before it can use the app. */
	mfaEnrollmentRequired?: boolean;
	createdAt: string;
	updatedAt: string;
}

/** The answer to an admin sending an activation invite. `inviteLink` only when it could not be emailed. */
export interface InviteResult {
	inviteDelivered: boolean;
	inviteLink?: string;
}

/** A project shared with a team (GET /teams/:id/projects): the team's permission and the caller's own. */
export interface TeamProject {
	id: number;
	name: string;
	isArchived: boolean;
	permission: Permission;
	access: Permission;
}

export interface Team {
	id: number;
	name: string;
	description?: string;
	ownerId?: number;
	/** Members must use two-factor authentication. */
	requireMfa?: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface Quote {
	id: number;
	text: string;
	author?: string | null;
	isActive: boolean;
	createdAt: string;
	updatedAt: string;
}

// ---------------------------------------------------------------------------
// API shapes. These mirror what the backend returns, so pages can be typed instead of `any`.
// ---------------------------------------------------------------------------

export type NodeType = 'project' | 'task';
export type NodeStatus = 'open' | 'in_progress' | 'done';
export type Permission = 'read' | 'write' | 'admin';
export type RelationKind = 'subtask' | 'blocks' | 'blocked_by' | 'related' | 'duplicate_of' | 'duplicated_by';
/** What an API token may do, weakest first: each includes the ones before it. */
export const TOKEN_SCOPES = ['read', 'add', 'write', 'archive', 'delete'] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];
/** What a limited token may do in one place; commenting is separate. */
export interface TokenGrant {
	scope: TokenScope;
	comment: boolean;
}

/** A project or a task (they share one table; `type` tells them apart). */
export interface Node {
	id: number;
	type: NodeType;
	/** Projects use `name`, tasks use `title`. */
	name?: string;
	title?: string;
	description?: string | null;
	status?: NodeStatus | null;
	priority?: number | null;
	percentDone?: number | null;
	/** In the creator's Inbox: captured without a project and not sorted yet. */
	inbox?: boolean;
	dueDate?: string | null;
	startDate?: string | null;
	/** The date has a time of day; otherwise it is a whole day (stored as its noon). */
	dueHasTime?: boolean;
	startHasTime?: boolean;
	repeatAfter?: number | null;
	repeatMode?: string | null;
	/** Weekly rule: ISO weekdays, comma-separated ("1,3,5"; 1 = Monday). */
	repeatWeekdays?: string | null;
	/** The series ends with the last occurrence due on this day. */
	repeatUntil?: string | null;
	/** Occurrences left, the current one included. */
	repeatCount?: number | null;
	/** Whether each new cycle unticks the done subtasks and checklist items (on unless the task opts out). */
	repeatResetSubtasks?: boolean;
	/** Checklist mode: the body is a list of tick-box items (`/tasks/:id/checklist`) instead of the description. */
	isChecklist?: boolean;
	/** Tasks from GET /tasks and /tasks/:id: ticked/total items of a checklist task (null for a text task). */
	checklistCount?: ChecklistCount | null;
	position?: number | null;
	isArchived?: boolean;
	ownerId?: number | null;
	createdBy?: number | null;
	parentId?: number | null;
	/** Tasks from GET /tasks: the project they belong to, also for subtasks (null: a personal task). */
	projectId?: number | null;
	/** Subtasks from GET /tasks: the title of the task they are part of. */
	parentTitle?: string | null;
	/**
	 * Tasks from GET /tasks and /tasks/:id: the deadline they live under (the strictest due date of their project
	 * and the projects above it; null: none). A task due after it is allowed, the UI warns.
	 */
	projectDeadline?: ProjectDeadline | null;
	bucketId?: number | null;
	/** Projects from GET /projects, GET /nodes and GET /nodes/:id, tasks from GET /tasks/:id and GET /tasks?archived=only: the current user's own permission. */
	access?: Permission;
	/** Whether the caller may delete or move the project (its owner, or the owner of a project above it). */
	canRemove?: boolean;
	/** GET /projects/:id: it is shared with the current user by name, so they can give that up. */
	canLeave?: boolean;
	/** Projects from GET /projects and /projects/:id: who owns it, when that is not the current user. */
	owner?: UserSummary;
	/**
	 * GET /tasks/:id and /projects/:id: the archived node that makes this one read-only (itself or the
	 * topmost archived one above it), or null. Only that node can be unarchived.
	 */
	archivedRoot?: ArchivedRoot | null;
	/** Present on GET /tasks/:id and GET /nodes/:id. */
	parent?: Node | null;
	children?: Node[];
	createdAt: string;
	updatedAt: string;
}
export type Task = Node;

/** An archived node: it and everything below it are hidden from lists and read-only. */
export interface ArchivedRoot {
	id: number;
	type: NodeType;
	title: string | null;
}

export interface ChecklistCount {
	done: number;
	total: number;
}

/** One tick-box line of a checklist task (not a node: no dates or assignees). */
export interface ChecklistItem {
	id: number;
	nodeId: number;
	title: string;
	done: boolean;
	position: number;
	doneAt: string | null;
}

/** What every checklist write answers: the item (null after a delete) and where the whole list stands. */
export interface ChecklistWriteResult extends ChecklistCount {
	item: ChecklistItem | null;
	allDone: boolean;
}

/** A project's due date as a deadline; `projectId` says which project it comes from. */
export interface ProjectDeadline {
	date: string;
	hasTime: boolean;
	projectId: number;
}

/** A project a user owns, as the admin sees it before deleting that user (GET /admin/users/:id/projects). */
export interface OwnedProject {
	id: number;
	name: string | null;
	trashed: boolean;
	/** How many users and teams it is shared with. */
	shares: number;
}
export type Project = Node;

/** The few public fields of another user (never email or hash). */
export interface UserSummary {
	id: number;
	username: string;
	name?: string | null;
	avatarUrl?: string | null;
}

export interface Comment {
	id: number;
	content: string;
	/** Null: the account was deleted. */
	author?: UserSummary | null;
	createdAt: string;
	/** When its author last changed it; null: never. */
	editedAt?: string | null;
}

/** One line of the audit trail. `changes` is `{ field: { from, to } }` for edits, or a few facts for deletions. */
export interface ActivityEntry {
	id: number;
	createdAt: string;
	action: string;
	nodeId: number;
	nodeType: 'task' | 'project' | 'idea';
	nodeTitle: string | null;
	projectId: number | null;
	/** `apiToken`/`apiTokenId`: the API token used, when an agent or a script of theirs did it. */
	actor: {
		id: number | null;
		username: string | null;
		apiToken?: string | null;
		apiTokenId?: number | null;
	};
	changes: Record<string, unknown> | null;
	/** Names of the places in `changes.parentId`, by id; one that is missing is not for the reader. */
	parents?: Record<number, string>;
}

/** A deleted task or project that can still be restored (the top of what was deleted together). */
export interface TrashEntry {
	id: number;
	type: 'task' | 'project' | 'idea' | 'document';
	title: string | null;
	/** What a document belongs to. */
	of?: { id: number; type: 'task' | 'project' | 'idea'; title: string };
	parentId: number | null;
	deletedAt: string;
	deletedBy: { id: number | null; username: string | null };
	/** It lies in something that is in the trash too and must come back first (`title` null: not for the reader). */
	trashedParent?: { id: number; title: string | null } | null;
	/** When it will be deleted for good. */
	purgeAt: string;
	/** Only its owner may delete it for good. */
	canPurge: boolean;
}

export interface ActivityPage {
	items: ActivityEntry[];
	/** Pass as `before` to fetch the next, older page; null at the end. */
	next: number | null;
}

/** A saved title and description of a task or project (newest first in the API). */
export interface NodeRevision {
	id: number;
	createdAt: string;
	nodeId: number;
	title: string | null;
	description?: string | null;
	/** The text of a document, which has no description. */
	content?: string;
	actor: { id: number | null; username: string | null };
}

export interface NodeRevisionPage {
	items: NodeRevision[];
	next: number | null;
}

export interface Attachment {
	id: number;
	filename: string;
	uploader?: UserSummary;
	createdAt: string;
}

export interface Reminder {
	id: number;
	reminderDate: string;
	/** Relative to the due date (both set): this many days before it, at this time ("HH:MM"). */
	daysBefore?: number | null;
	atTime?: string | null;
	/** When the notification went out; null while it is still pending. */
	sentAt?: string | null;
	/** Whose it is: only they are reminded, and only they can remove it. Null: an old one nobody is named for. */
	owner?: UserSummary | null;
}

export interface TaskRelation {
	id: number;
	kind: RelationKind;
	node?: Node;
	relatedNode?: Node;
}

export interface Label {
	id: number;
	/** For a built-in label only the English fallback; show it with `labelTitle` (`lib/labels.ts`). */
	title: string;
	color?: string | null;
	/** Set on the shared built-in labels; these cannot be edited or deleted. */
	builtinKey?: string | null;
	createdBy?: number | null;
}

export interface TaskLabel {
	id: number;
	label?: Label;
}

export interface TaskAssignee {
	id: number;
	user?: UserSummary;
	/** False: they can no longer open the task (access lost, or their account is locked). */
	canOpen?: boolean;
}

export type TeamRole = 'member' | 'manager';

export interface TeamMember {
	id: number;
	role: TeamRole;
	user?: UserSummary;
	team?: Team;
}

export interface ProjectMember {
	id: number;
	permission: Permission;
	user?: UserSummary;
}

/** A Kanban column of a project; a task placed in it takes its status. */
export interface KanbanBucket {
	id: number;
	title: string;
	status: NodeStatus;
	position: number;
	limit?: number | null;
}

export type NotificationType =
	| 'task_assigned'
	| 'task_comment'
	| 'project_added'
	| 'team_added'
	| 'project_transferred'
	| 'project_transferred_away'
	| 'task_reminder'
	| 'token_paused'
	| 'approval_requested'
	| 'webhook_disabled'
	| 'deletion_stopped';

export interface AppNotification {
	id: number;
	message: string;
	read: boolean;
	createdAt: string;
	/** Set for system-generated notifications; the text is then built from `params` in the user's language. */
	type?: NotificationType | null;
	/** The task or project it is about. */
	nodeId?: number | null;
	/** JSON: { actor, title, kind }. */
	params?: string | null;
}

export interface SearchResults {
	tasks: Node[];
	projects: Node[];
	/** There are more than those given. */
	moreTasks: boolean;
	moreProjects: boolean;
	documents: FoundDocument[];
	moreDocuments: boolean;
}

/** A document that a search found, with what it belongs to. */
export interface FoundDocument {
	id: number;
	title: string;
	excerpt: string;
	node: { id: number; type: 'task' | 'project' | 'idea'; title: string };
}

export interface SessionInfo {
	id: number;
	userAgent?: string;
	ipAddress?: string;
	createdAt: string;
	lastUsedAt?: string;
	current: boolean;
}

export interface ApiTokenInfo {
	id: number;
	name: string;
	tokenPrefix?: string;
	/** Only what is listed below; otherwise everything the user can reach, with `scope`. */
	limited: boolean;
	/** Null for a limited token. */
	scope: TokenScope | null;
	/** `name` is null for a project the user can no longer see; a project covers those below it. */
	projects: (TokenGrant & { projectId: number; name: string | null })[];
	/** Tasks outside any project, the Inbox included. */
	personal: TokenGrant | null;
	ideas: TokenScope | null;
	/** Changes per hour before it is paused: null = the server's default, 0 = no limit. */
	changeLimit: number | null;
	/** The limit that applies, the default filled in (0 = none). */
	effectiveChangeLimit: number;
	/** Set while it is paused at its limit: it can only read until resumed. */
	pausedAt: string | null;
	/** Set by a password reset: it does nothing at all until resumed. */
	suspendedAt: string | null;
	/** What waits for the user's approval before it is done. */
	approvalKinds: ApprovalKind[];
	expiresAt?: string | null;
	lastUsedAt?: string | null;
	createdAt: string;
}

/** Risky things an API token may only propose; the user approves or rejects them (`/approvals`). */
export const APPROVAL_KINDS = ['delete', 'move', 'comment', 'bulk', 'share'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

/** GET /tokens/projects: a project a token can be limited to. */
export interface TokenProjectOption {
	id: number;
	name: string;
	parentId: number | null;
	/** Other people can see it too. */
	shared: boolean;
}

export interface CalendarFeedInfo {
	id: number;
	name: string;
	tokenPrefix: string;
	/** Only this project (and the projects below it); null = every task the user can see. */
	projectId: number | null;
	/** That project; null also when the user cannot open it any more. */
	project: { id: number; name: string; archived: boolean } | null;
	lastUsedAt?: string | null;
	/** Stopped by a password reset until resumed. */
	suspendedAt?: string | null;
	createdAt: string;
}

export interface WebhookInfo {
	id: number;
	url: string;
	event: string;
	active: boolean;
	/** When a password reset switched it off; null once it is on again. */
	suspendedAt?: string | null;
	hasSecret?: boolean;
	projectId?: number | null;
	/** Latest delivery: HTTP status (null if none came), error text, time; and the failure streak. */
	lastStatus?: number | null;
	lastError?: string | null;
	lastDeliveryAt?: string | null;
	failureCount?: number;
	/** When deliveries were last given up because too many were waiting. */
	droppedAt?: string | null;
	/** Project webhooks: who set it up (null: not known), and whether it stopped (no longer a Manager, or locked). */
	author?: { id: number; username: string; name?: string | null } | null;
	stopped?: boolean;
}

/** What a saved filter stores (validated by the backend; see FilterCriteriaDto). */
export type DuePreset = 'overdue' | 'today' | 'week' | 'month' | 'none';
export interface FilterCriteria {
	status?: NodeStatus;
	priority?: number;
	projectId?: number;
	search?: string;
	due?: DuePreset;
	hideDone?: boolean;
}
export interface SavedFilter {
	id: number;
	name: string;
	description?: string | null;
	filters?: FilterCriteria | null;
}

/** GET /tasks/:id/completions: how often a repeating task was completed. */
export interface CompletionHistory {
	total: number;
	/** Latest completions in a row made on time. */
	streak: number;
	/** Checklist tasks: items ticked out of all items over the latest cycles (0..1); null otherwise. */
	successRate: number | null;
	items: {
		id: number;
		completedAt: string;
		dueDate: string | null;
		dueHasTime: boolean;
		completedBy: number | null;
		/** Finished in time, judged by the server. */
		onTime: boolean;
		/** Checklist tasks: items ticked when this cycle was completed, out of `itemsTotal`. */
		itemsDone: number | null;
		itemsTotal: number | null;
	}[];
}
