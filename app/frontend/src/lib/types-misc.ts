import type {
	ActivityEntry,
	ApprovalKind,
	Permission,
	SessionInfo,
	Team,
	TeamMember,
	TeamRole,
	UserSummary
} from './types';

export type { Team, TeamMember, ProjectMember, Label, SessionInfo, ApiTokenInfo, WebhookInfo } from './types';

/** A private note (GET /ideas): the creator's own, or one shared with the viewer through a team. */
export interface Idea {
	id: number;
	text: string;
	createdAt: string;
	isMine: boolean;
	owner: { id: number; username: string; name: string | null } | null;
	/** Omitted (null) when the viewer cannot read the project. */
	project: { id: number; name: string } | null;
	/** Teams it is shared with; only reported to its creator. */
	sharedTeamIds: number[];
	/** Ticked off by its creator. */
	done: boolean;
	/** In the creator's Inbox (always false for ideas of others). */
	inbox: boolean;
}

/** What an idea can be turned into (POST /ideas/:id/convert). */
export type IdeaTarget = 'task' | 'project';

/** GET /ideas/trash items. */
export interface IdeaTrashEntry {
	id: number;
	text: string;
	deletedAt: string;
	/** When it will be deleted for good. */
	purgeAt: string;
}

export type ItemType = 'task' | 'project' | 'idea';

/** A Markdown document of a task, project or idea, as lists give it (without its text). */
export interface DocumentInfo {
	id: number;
	nodeId: number;
	title: string;
	/** The server's place for it; lists come in that order. */
	order: number;
	/** Goes up with every saved change of the title or the text. */
	version: number;
	createdAt: string;
	updatedAt: string;
	/** Null: the account was deleted. */
	createdBy: UserSummary | null;
	updatedBy: UserSummary | null;
}

export interface DocumentView extends DocumentInfo {
	content: string;
}

/** GET .../documents/:id */
export interface DocumentDetail extends DocumentView {
	/** The viewer may change it. */
	canWrite: boolean;
	item: { id: number; type: ItemType; title: string };
}

/** A deleted document (GET /documents/trash, .../documents/trash). */
export interface DocumentTrashEntry {
	id: number;
	title: string;
	deletedAt: string;
	deletedBy: { id: number | null; username: string | null };
	purgeAt: string;
	canPurge: boolean;
	node: { id: number; type: ItemType; title: string };
}

/** GET /teams items; `members` is only present when the backend joined them. */
/** A team with its members, as the app admin sees every team. */
export interface AdminTeam extends Team {
	members: { id: number; role: TeamRole; user: UserSummary }[];
}

export interface TeamWithMembers extends Team {
	members?: TeamMember[];
}

/** GET /projects/:id/teams rows. */
export interface ProjectTeamMember {
	id: number;
	permission: Permission;
	team?: Team;
}

/** GET /info */
export interface AppInfo {
	name?: string;
	version?: string;
}

/** POST /tokens: the raw token is only returned once. */
export interface CreatedCalendarFeed {
	id: number;
	name: string;
	rawToken: string;
}

export interface CreatedApiToken {
	id: number;
	name: string;
	rawToken: string;
}

/** Why a change of an API token is left as it is when undoing (`GET /tokens/:id/undo`). */
export type UndoSkipReason =
	'changed_since' | 'gone' | 'in_trash' | 'already_undone' | 'not_undoable' | 'holds_moved' | 'not_selected';

/** One change of the token, and whether undoing it is possible. */
export interface UndoPreviewItem {
	entry: ActivityEntry;
	status: 'undo' | 'skip';
	reason?: UndoSkipReason;
	/** Goes with the task, project or idea the token created. */
	withNode?: boolean;
	/** Fields of a change that stay as they are. */
	keptFields?: string[];
}

export interface UndoPreview {
	tokenName: string | null;
	items: UndoPreviewItem[];
	/** More changes than listed: undo these, then look again. */
	more: boolean;
}

/** `POST /tokens/:id/undo`: what became of each change. */
export interface UndoResultItem {
	entryId: number;
	status: 'done' | 'skip' | 'failed' | 'stopped';
	reason?: UndoSkipReason;
	message?: string;
}

export type { UserSummary };

/** GET /user/sessions rows (SessionInfo plus the expiry the backend adds). */
export interface SessionRow extends SessionInfo {
	expiresAt?: string | null;
}

/** GET and PUT /user/settings/avatar(/upload) */
export interface AvatarSettings {
	avatarUrl?: string | null;
}

/** A one-line dashboard note (GET /notes). */
/** A plugin setting as the API shows it; a secret never comes back, only whether it is set. */
export interface PluginFieldView {
	key: string;
	kind: 'text' | 'secret' | 'select';
	required?: boolean;
	options?: string[];
	default?: string;
	maxLength?: number;
	value: string | null;
	isSet?: boolean;
}

/** GET /admin/plugins */
export interface AdminPlugin {
	key: string;
	name: string;
	description: string;
	enabled: boolean;
	hasUserSettings: boolean;
	isChannel: boolean;
	fields: PluginFieldView[];
}

/** The notification types a channel can carry (same list as the backend). */
export const NOTIFICATION_TYPES = [
	'task_assigned',
	'task_comment',
	'task_reminder',
	'project_added',
	'team_added',
	'project_transferred',
	'project_transferred_away',
	'token_paused',
	'approval_requested',
	'webhook_disabled',
	'deletion_stopped'
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** GET /user/plugins: the signed-in user's own settings for one enabled plugin. */
export interface UserPlugin {
	key: string;
	name: string;
	description: string;
	isChannel: boolean;
	configured: boolean;
	enabled: boolean;
	/** When a password reset switched it off; null once it is on again. */
	suspendedAt: string | null;
	types: NotificationType[];
	fields: PluginFieldView[];
	/** Plugins that link the destination themselves (e.g. Telegram): whether it is linked, and to what. */
	account: { connected: boolean; label: string | null } | null;
	lastDeliveryAt: string | null;
	lastError: string | null;
	/** When messages were left out because too many were waiting; null once the settings are saved. */
	droppedAt: string | null;
}

/** A date in a template: whole days after its first day, at "HH:MM". */
export interface TemplateDayTime {
	day: number;
	time: string;
}

/** One project or task of a template (see the backend's `template.types.ts`). */
export interface TemplateNode {
	type: 'project' | 'task';
	title: string;
	description: string | null;
	priority: number | null;
	start?: TemplateDayTime;
	due?: TemplateDayTime;
	repeatAfter?: number | null;
	/** A checklist task: its item titles, in order. */
	isChecklist?: boolean;
	checklist?: string[];
	labels: { title: string; color: string | null }[];
	children: TemplateNode[];
}

/** GET /templates items: the user's own templates (`id`) and the built-in starters (`key`). */
export interface TemplateSummary {
	id: number | null;
	key: string | null;
	builtIn: boolean;
	kind: 'project' | 'task';
	name: string;
	description: string | null;
	taskCount: number;
	/** Whether it has dates, i.e. whether a start day makes a difference. */
	hasDates: boolean;
	createdAt: string | null;
}

/** GET /templates/:id and /templates/builtin/:key. */
export interface TemplateDetail extends TemplateSummary {
	tree: { version: number; kind: 'project' | 'task'; root: TemplateNode };
}

/** A single sign-on provider as the sign-in page and settings see it (from `/auth/config`). */
export interface SsoProvider {
	slug: string;
	name: string;
}

/** GET /user/identities: an account at an identity provider linked to the user. */
export interface LinkedIdentity {
	id: number;
	providerId: number;
	providerSlug: string;
	providerName: string;
	/** The address at the provider (display only; may differ from the account's own). */
	email: string | null;
	createdAt: string;
	lastLoginAt: string | null;
}

/** GET /admin/sso/providers: one identity provider (the client secret itself is never returned). */
export interface AdminSsoProvider {
	id: number;
	slug: string;
	name: string;
	issuer: string;
	clientId: string;
	hasClientSecret: boolean;
	scopes: string;
	linkByEmail: boolean;
	allowedDomains: string | null;
	enabled: boolean;
	sortOrder: number;
}

/** One public share link as its owner sees it (`/share-links`). `active` is false once the creator no longer owns the item. */
export interface ShareLinkInfo {
	id: number;
	nodeId: number;
	createdBy: number;
	createdAt: string;
	tokenPrefix: string;
	expiresAt: string | null;
	lastUsedAt: string | null;
	/** It shows the documents of everything in it too. */
	includesDocuments: boolean;
	active: boolean;
}

/** GET /share-links/node/:id */
export interface ShareLinksOfNode {
	enabled: boolean;
	canShare: boolean;
	links: ShareLinkInfo[];
}

/** GET /share-links: every link the user created, with the item it shows. */
export interface MyShareLink extends ShareLinkInfo {
	nodeType: 'project' | 'task';
	nodeTitle: string | null;
}

/** One project or task as a share link shows it (public, read-only: no people, labels or attachments). */
export interface SharedNode {
	id: number;
	type: 'project' | 'task';
	title: string;
	description: string | null;
	status: 'open' | 'in_progress' | 'done' | null;
	priority: number | null;
	startDate: string | null;
	startHasTime: boolean;
	dueDate: string | null;
	dueHasTime: boolean;
	percentDone: number | null;
	isArchived: boolean;
	parentId: number | null;
	position: number | null;
}

/** GET /shared/:token (no session). */
export interface SharedView {
	rootId: number;
	nodes: SharedNode[];
	/** Empty unless the link includes them; the text comes from POST /shared/document. */
	documents: { id: number; nodeId: number; title: string }[];
	truncated: boolean;
	expiresAt: string | null;
}

/** What an API token asked to do, kept for the user's approval (`GET /approvals`). */
export type ProposalStatus = 'pending' | 'running' | 'done' | 'failed' | 'rejected' | 'expired';

export interface ProposalPlace {
	id: number;
	name: string;
}

/** What the user is shown before deciding, made when the agent asked. */
export interface ProposalSummary {
	item?: { id: number; type: string; title: string };
	/** `delete`: the title of the item's document it is about, not the item itself. */
	document?: string;
	/** `delete`, `share`: how many tasks and subprojects go along. */
	below?: number;
	/** `move`: null = personal (outside any project). */
	from?: ProposalPlace | null;
	to?: ProposalPlace | null;
	/** `comment`: the whole text. */
	text?: string;
	/** `share`: who would be able to see it. */
	person?: { id: number; username: string; name: string | null };
	/** How many other people can see it where it ends up. */
	audience?: number;
	/** `bulk`: how many tasks, the first titles, what changes. */
	count?: number;
	titles?: string[];
	fields?: Record<string, unknown>;
	dates?: {
		id: number;
		title: string;
		from: { start: string | null; due: string | null };
		to: { start: string | null; due: string | null };
	}[];
}

export interface Proposal {
	id: number;
	kind: ApprovalKind;
	status: ProposalStatus;
	apiTokenId: number | null;
	apiTokenName: string;
	summary: ProposalSummary;
	/** Pending only: something it is about changed since, so it can no longer be approved. */
	changedSince?: boolean;
	result: { status: number; id?: number; message?: string } | null;
	reason: string | null;
	createdAt: string;
	expiresAt: string;
	decidedAt: string | null;
}
