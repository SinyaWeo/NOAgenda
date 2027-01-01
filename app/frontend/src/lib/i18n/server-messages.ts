import type { MessageKey } from './messages';
import { t } from './translate';
import type { Params } from './core';

/**
 * The backend answers in English. These tables turn the messages people actually see into the
 * current language; anything unknown is shown as the server sent it (never hidden).
 */
const EXACT: Record<string, MessageKey> = {
	'Too many failed attempts, try again later': 'errors.server.tooManyAttempts',
	'A project can only be placed under a project': 'errors.server.projectUnderProject',
	'User not found': 'errors.server.userNotFound',
	'You cannot assign this task to that user': 'errors.server.cannotAssign',
	'That user has no access to this task': 'errors.server.assigneeNoAccess',
	'Only the creator can sort this task': 'errors.server.onlyCreatorSorts',
	'Timed out': 'errors.server.timedOut',
	'Redirects are not followed': 'errors.server.noRedirects',
	'No webhook address is set': 'errors.server.noWebhookUrl',
	'File not found on disk': 'errors.server.fileMissing',
	'Invalid role': 'errors.server.invalidRole',
	'Projects cannot be transferred to the user being deleted': 'errors.server.transferToDeleted',
	'The request was cancelled meanwhile': 'errors.server.requestCancelled',
	'The same change is still being saved': 'errors.server.stillSaving',
	'Confirm that a database backup was done and verified': 'errors.server.confirmBackup',
	"Confirm that other users' private ideas and quick notes move to the sole user":
		'errors.server.confirmPrivateData',
	'This plugin is not a notification channel': 'errors.server.notChannel',
	'Invalid start date': 'errors.server.startDateInvalid',
	'Range must be between 0 and 100 days': 'errors.server.rangeTooLong',
	Interrupted: 'errors.server.interrupted',
	'color must be a hex colour like #6366f1': 'errors.server.colorFormat',
	'url must point to a public address': 'errors.server.urlInternal',
	'Unknown plugin': 'errors.server.pluginUnavailable',
	'Invalid file path': 'errors.server.fileMissing',
	'taskId is required as a query parameter': 'errors.server.taskRequired',
	'taskId query parameter is required': 'errors.server.taskRequired',
	'Invalid credentials, or the account is temporarily locked': 'errors.server.invalidCredentials',
	'Please verify your email address first': 'errors.server.emailNotVerified',
	'The address cannot be changed while this server cannot send email': 'errors.server.emailChangeNeedsMail',
	'username must not contain line breaks or invisible characters': 'errors.server.nameCharacters',
	'name must not contain line breaks or invisible characters': 'errors.server.nameCharacters',
	'At most 20 webhooks are allowed here: delete one first': 'errors.server.tooManyWebhooks',
	'Username or email is already in use': 'errors.server.usernameOrEmailTaken',
	'Email is already in use': 'errors.server.usernameOrEmailTaken',
	'This account can sign in already': 'errors.server.canSignIn',
	'The address of this account cannot be changed here. Ask your administrator.': 'errors.server.addressFixed',
	'This API token is paused. Resume it first, then approve this.': 'errors.server.resumeTokenFirst',
	'The password was changed meanwhile, please sign in again': 'errors.server.passwordChanged',
	'Two-factor authentication was changed meanwhile, please sign in again': 'errors.server.mfaChanged',
	'The recovery codes were changed in another window, please try again': 'errors.server.recoveryCodesChanged',
	'Somebody else changed this item in the meantime': 'errors.server.checklistItemChanged',
	'Enter the signing secret again for the new address, or remove it': 'settings.webhooks.secretAgain',
	'Registration is closed': 'errors.server.registrationClosed',
	'A valid invite code is required to register': 'errors.server.inviteRequired',
	'You must accept the Terms of Service and Privacy Policy to register': 'errors.server.termsRequired',
	'Incorrect current password': 'errors.server.wrongCurrentPassword',
	'Incorrect password': 'errors.server.wrongPassword',
	'Step-up required': 'errors.server.stepUpRequired',
	'Not available in single-user mode': 'errors.server.singleUserMode',
	'Single-user mode is already on': 'errors.server.singleUserOn',
	'Single-user mode is not on': 'errors.server.singleUserOff',
	'The typed username does not match the chosen user': 'errors.server.usernameMismatch',
	'The sole user must be an active admin': 'errors.server.soleUserInvalid',
	'That user already owns the project': 'errors.server.alreadyOwner',
	'The new project owner must be an active user': 'errors.server.ownerInactive',
	'Step-up needs a signed-in session': 'errors.server.stepUpRequired',
	'The server is restarting. Try again in a moment.': 'errors.server.restarting',
	'The server is not available at the moment. Try again shortly.': 'errors.server.unavailable',
	'The server has no room left to save this. Tell its administrator.': 'errors.server.diskFull',
	'This is the only administrator left. Make someone else an administrator first.':
		'errors.server.onlyAdminLeft',
	'You are the only administrator. Make someone else an administrator first.': 'errors.server.lastAdmin',
	'Invalid or expired reset token': 'errors.server.resetTokenInvalid',
	'Invalid or expired verification link': 'errors.server.verifyTokenInvalid',
	'Plugins cannot be switched on in the demo': 'errors.server.pluginsDemo',
	// Steps of undoing an API token's changes, as the server's loopback calls word a refusal.
	'Not found (it does not exist, or you have no access to it)': 'errors.notFound',
	'The server failed to handle this request': 'common.somethingWentWrong',
	'This proposal has been answered already': 'errors.server.proposalDecided',
	'This proposal has expired': 'errors.server.proposalExpired',
	'Something it is about has changed since it was asked; reject it or ask again':
		'errors.server.proposalChanged',
	'This API token reached its limit of changes and is paused: it can still read, but its owner must resume it in the app (Settings > API tokens) before it can change anything':
		'errors.server.tokenPaused',
	'This API token was stopped by a password reset: its owner must resume it in the app (Settings > API tokens)':
		'errors.server.tokenSuspended',
	'This API token is still busy with its earlier changes: try again in a moment': 'errors.server.tokenBusy',
	'Public share links are turned off by the administrator': 'errors.server.shareLinksDisabled',
	'The expiry must be in the future': 'errors.server.shareLinkExpiryPast',
	'Two-factor authentication is on: enter a code from your authenticator app': 'errors.server.stepUpCode',
	'Two-factor authentication is off: enter your password': 'errors.server.stepUpPassword',
	'The change of the authenticator app has expired, please start again': 'errors.server.mfaReplaceExpired',
	'This plugin is not available': 'errors.server.pluginUnavailable',
	'This chat host is not allowed on this server': 'errors.server.chatHostNotAllowed',
	'Allowed hosts must be host names separated by commas': 'errors.server.allowedHostsInvalid',
	'Save your settings first': 'errors.server.pluginSaveFirst',
	'Connect it before switching it on': 'errors.server.pluginConnectFirst',
	'Telegram could not be reached. Try again later.': 'errors.server.telegramUnreachable',
	'This is not a Telegram bot token': 'errors.server.telegramTokenFormat',
	'Telegram did not accept this bot token': 'errors.server.telegramTokenRejected',
	'Telegram is not connected': 'errors.server.telegramNotConnected',
	'The bot was blocked or the chat no longer exists. Connect Telegram again.':
		'errors.server.telegramBlocked',
	'Disconnected from Telegram (/stop).': 'errors.server.telegramStopped',
	'This dependency would create a cycle': 'errors.server.dependencyCycle',
	'The date must be between the years 1900 and 2200': 'errors.server.dateYear',
	'A task cannot start after it is due': 'errors.server.startAfterDue',
	'These items are already related that way': 'errors.server.relationExists',
	'An item cannot block something inside it': 'errors.server.blocksInside',
	'Only the person who set a reminder can remove it': 'errors.server.notYourReminder',
	'Somebody else changed this text in the meantime': 'errors.server.textChanged',
	'A task cannot be related to itself': 'errors.server.relatedToItself',
	'This item is archived. Restore it before making changes.': 'errors.server.archived',
	'This item is inside an archived project. Restore that project instead.': 'errors.server.archivedParent',
	'A project cannot be related to itself': 'errors.server.relatedToItself',
	'A checklist can hold at most 200 items': 'errors.server.checklistFull',
	'This task is not a checklist': 'errors.server.notChecklist',
	'The order must list every item of the checklist once': 'errors.server.checklistOrder',
	'Only tasks can be checklists': 'errors.server.onlyTasksChecklist',
	'This checklist is too long to become one text': 'errors.server.checklistTooLong',
	'Switch checklist mode one task at a time': 'errors.server.checklistBulk',
	'A task can only be related to another task': 'errors.server.taskRelationType',
	'A project can only be related to another project': 'errors.server.projectRelationType',
	'A subproject cannot be due after a project above it': 'errors.server.subprojectAfterParent',
	'This is too large to save as a template': 'errors.server.templateTooLarge',
	'You have reached the maximum number of templates': 'errors.server.templateLimit',
	'A template cannot be placed there': 'errors.server.templateWrongParent',
	'The file is not a supported export': 'errors.server.importUnreadable',
	'The file has too many items to import': 'errors.server.importTooLarge',
	'The file has nothing to import': 'errors.server.importEmpty',
	'An import can only be placed in a project': 'errors.server.importWrongParent',
	'This user has no pending invitation': 'errors.server.noPendingInvite',
	'Invalid refresh token': 'errors.server.sessionInvalid',
	'Session expired': 'errors.server.sessionExpired',
	'No session': 'errors.server.sessionInvalid',
	'Cannot change your own role': 'errors.server.ownRole',
	'Cannot lock your own account': 'errors.server.ownLock',
	'Cannot delete your own account': 'errors.server.ownDelete',
	'A team must keep at least one manager': 'errors.server.lastManager',
	'Only an admin can remove a manager': 'errors.server.managerRemoval',
	'That user is already in the team': 'errors.server.alreadyInTeam',
	'You already have a team with that name': 'errors.server.teamNameTaken',
	'Account is locked': 'errors.server.accountLocked',
	'Restore the parent first': 'errors.server.restoreParentFirst',
	'A node cannot be its own parent': 'errors.server.ownParent',
	'A node cannot be moved under its own descendant': 'errors.server.ownDescendant',
	'Invalid or too deeply nested parent': 'errors.server.badParent',
	'This API token is read-only': 'errors.server.tokenReadOnly',
	'This API token cannot change existing data': 'errors.server.tokenNoChanges',
	'This API token is limited to chosen projects and cannot do this': 'errors.server.tokenLimited',
	'This API token cannot comment': 'errors.server.tokenNoComments',
	'Choose at least one project, personal tasks or ideas': 'errors.server.tokenEmpty',
	'This API token cannot archive': 'errors.server.tokenNoArchiving',
	'This API token cannot delete, or restore from the trash': 'errors.server.tokenNoDeleting',
	'Admin actions require an interactive login, not an API token': 'errors.server.tokenNoAdmin',
	'The token name contains characters that are not allowed': 'errors.server.tokenName',
	'This action requires an interactive login, not an API token': 'errors.server.tokenNoInteractive',
	'One item can have at most 100 documents': 'errors.server.tooManyDocuments',
	'Your storage quota is full: delete some attachments first': 'errors.server.quotaFull',
	'No file uploaded': 'errors.server.noFile',
	'File too large': 'errors.tooLarge',
	'Your data export is already being prepared: wait until it is finished': 'errors.server.exportRunning',
	'The file is not a valid JPEG, PNG, GIF or WebP image': 'errors.server.badImage',
	'Avatar must be a JPEG, PNG, GIF or WebP image': 'errors.server.badImage',
	'taskId is required': 'errors.server.taskRequired',
	'No fields to update': 'errors.server.nothingToUpdate',
	'url must be a valid http(s) URL': 'errors.server.urlInvalid',
	'url must not contain a username or password': 'errors.server.urlCredentials',
	'url must point to a public address, not an internal one': 'errors.server.urlInternal',
	'An item with the same unique value already exists': 'errors.server.duplicate',
	'A referenced item does not exist': 'errors.server.missingReference',
	'A required field is missing': 'errors.server.fieldMissing',
	'A value has an invalid format': 'errors.server.valueFormat',
	'A value is out of range': 'errors.server.valueRange',
	'Someone else was changing this at the same moment. Try again.': 'errors.server.busy',
	'A value is too long': 'errors.server.valueTooLong',
	'This item is still in use and cannot be removed': 'errors.server.inUse',
	'Internal server error': 'errors.server.generic',
	'q is required (at least 3 characters)': 'errors.server.queryTooShort',
	'A project needs at least one bucket for each status': 'errors.server.lastBucketOfStatus',
	'Unknown kanban bucket': 'errors.server.unknownBucket',
	'Only the project owner can move a task to a project with another owner or out of the project':
		'errors.server.moveNeedsOwner',
	'The status does not match the kanban bucket': 'errors.server.bucketStatusMismatch',
	"Only the project owner can share it with people outside the project's teams":
		'errors.server.outsideTeamShare',
	'Set a due date first': 'errors.server.noDueDate',
	'Give either a reminder date or days before the due date': 'errors.server.reminderKind',
	'Invalid code': 'errors.server.invalidCode',
	'Unknown sign-in provider': 'errors.server.ssoUnknownProvider',
	'No account is linked to this sign-in': 'errors.server.ssoNotLinked',
	'The sign-in has expired, please start again': 'errors.server.ssoExpired',
	'Sign-in with the identity provider failed': 'errors.server.ssoFailed',
	'The identity provider cannot be reached right now': 'errors.server.ssoUnreachable',
	'This account cannot be used here: its email domain is not allowed': 'errors.server.ssoDomain',
	'This account is already linked to another user': 'errors.server.ssoTaken',
	'You already linked an account of this provider; unlink it first': 'errors.server.ssoAlreadyLinked',
	'This account is already linked': 'errors.server.ssoLinkedAlready',
	'Linked account not found': 'errors.server.ssoIdentityNotFound',
	'Provider not found': 'errors.server.ssoProviderNotFound',
	'Another provider already uses this slug': 'errors.server.ssoSlugTaken',
	'slug may contain lowercase letters, digits and dashes only': 'errors.server.ssoSlugFormat',
	'The issuer must use https': 'errors.server.ssoIssuerHttps',
	'The sign-in has expired, please enter your password again': 'errors.server.mfaChallengeExpired',
	'Set up two-factor authentication first': 'errors.server.mfaEnrollmentRequired',
	'Two-factor authentication is already on': 'errors.server.mfaAlreadyOn',
	'Two-factor authentication is not on': 'errors.server.mfaNotOn',
	'Start the setup first': 'errors.server.mfaStartFirst',
	'Two-factor authentication is required for your account': 'errors.server.mfaRequired',
	'Turn on two-factor authentication for your own account first': 'errors.server.mfaOwnFirst',
	'Change your own two-factor authentication in your account settings': 'errors.server.mfaOwnReset',
	'This action is disabled on the demo': 'errors.server.demoDisabled'
};

/** Fields of the API as the forms call them; any other keeps its API name. */
const FIELDS: Record<string, MessageKey> = {
	name: 'common.field.name',
	title: 'common.field.title',
	description: 'common.field.description',
	status: 'common.field.status',
	priority: 'common.field.priority',
	dueDate: 'common.field.dueDate',
	percentDone: 'common.field.progress',
	email: 'common.field.email',
	password: 'common.field.password',
	username: 'common.field.username',
	language: 'common.field.language',
	theme: 'common.field.theme',
	startDate: 'errors.field.startDate',
	content: 'errors.field.comment',
	text: 'errors.field.text',
	url: 'errors.field.url',
	timezone: 'errors.field.timezone',
	code: 'errors.field.code',
	newPassword: 'errors.field.newPassword',
	oldPassword: 'errors.field.currentPassword',
	reason: 'errors.field.reason',
	author: 'errors.field.author',
	appName: 'errors.field.appName',
	inviteCode: 'errors.field.inviteCode',
	secret: 'settings.webhooks.secret',
	search: 'errors.field.search',
	repeatAfter: 'errors.field.repeatAfter',
	repeatUntil: 'errors.field.repeatUntil',
	repeatCount: 'errors.field.repeatCount'
};

function fieldLabel(name: string): string {
	const key = Object.hasOwn(FIELDS, name) ? FIELDS[name] : undefined;
	return key ? t(key) : name;
}

/** Messages with a value in them, first of all class-validator's "<field> must be ...". */
const PATTERNS: [RegExp, (m: RegExpExecArray) => [MessageKey, Params]][] = [
	[
		/^Could not read the OpenID configuration of the issuer: (.+)$/,
		(m) => ['errors.server.ssoDiscoveryFailed', { reason: m[1] }]
	],
	[/^File too large \((\d+) MB maximum\)$/, (m) => ['errors.server.fileTooLarge', { n: m[1] }]],
	[/^File type '(.*)' is not allowed$/, (m) => ['errors.server.fileType', { type: m[1] || '?' }]],
	[
		/^The file is not a valid (.+) \(its content does not match its type\)$/,
		(m) => ['errors.server.fileContent', { type: m[1] }]
	],
	[/^Invalid scope "(.+)"$/, (m) => ['errors.server.ssoInvalidScope', { value: m[1] }]],
	[/^Invalid email domain "(.+)"$/, (m) => ['errors.server.ssoInvalidDomain', { value: m[1] }]],
	[
		/^Due after the project deadline: (\d+) tasks, (\d+) subprojects$/,
		(m) => ['errors.server.dueAfterDeadline', { tasks: m[1], subprojects: m[2] }]
	],
	[
		/^You are the only manager of: (.+)\. Delete the team or ask an admin to appoint another manager first\.$/,
		(m) => ['errors.server.onlyManagerOf', { teams: m[1] }]
	],
	[
		/^(\w+) must be longer than or equal to (\d+) characters$/,
		(m) => ['errors.validation.minLength', { field: fieldLabel(m[1]), n: m[2] }]
	],
	[
		/^(\w+) must be shorter than or equal to (\d+) characters$/,
		(m) => ['errors.validation.maxLength', { field: fieldLabel(m[1]), n: m[2] }]
	],
	[
		/^(\w+) must be at most (\d+) bytes/,
		(m) => ['errors.validation.maxBytes', { field: fieldLabel(m[1]), n: m[2] }]
	],
	[/^(\w+) must be an email$/, (m) => ['errors.validation.email', { field: fieldLabel(m[1]) }]],
	[/^(\w+) should not be empty$/, (m) => ['errors.validation.notEmpty', { field: fieldLabel(m[1]) }]],
	[/^(\w+) must be a string$/, (m) => ['errors.validation.string', { field: fieldLabel(m[1]) }]],
	[/^(\w+) must be an integer number$/, (m) => ['errors.validation.integer', { field: fieldLabel(m[1]) }]],
	[/^(\w+) must be a number/, (m) => ['errors.validation.number', { field: fieldLabel(m[1]) }]],
	[
		/^(\w+) must not be less than (\d+)$/,
		(m) => ['errors.validation.min', { field: fieldLabel(m[1]), n: m[2] }]
	],
	[
		/^(\w+) must not be greater than (\d+)$/,
		(m) => ['errors.validation.max', { field: fieldLabel(m[1]), n: m[2] }]
	],
	[/^(\w+) must be a valid time zone/, (m) => ['errors.validation.timezone', { field: fieldLabel(m[1]) }]],
	[
		/^(\w+) must be one of the following values: (.+)$/,
		(m) => ['errors.validation.oneOf', { field: fieldLabel(m[1]), values: m[2] }]
	],
	[
		/^(\w+) must be a valid ISO 8601 date string$/,
		(m) => ['errors.validation.date', { field: fieldLabel(m[1]) }]
	],
	[
		/^(\w+) must not contain line breaks or invisible characters$/,
		(m) => ['errors.validation.characters', { field: fieldLabel(m[1]) }]
	],
	[/^(\w+) must not contain @$/, (m) => ['errors.validation.noAt', { field: fieldLabel(m[1]) }]],
	[/^(\w+) must be text$/, (m) => ['errors.validation.string', { field: fieldLabel(m[1]) }]],
	[/^(\w+) is too long$/, (m) => ['errors.validation.tooLong', { field: fieldLabel(m[1]) }]],
	[/^(\w+) has an unknown value$/, (m) => ['errors.validation.unknownValue', { field: fieldLabel(m[1]) }]],
	[/^(\S+) is not an allowed chat host$/, (m) => ['errors.server.hostNotAllowed', { host: m[1] }]],
	[/^Fill in before switching it on: (.+)$/, (m) => ['errors.server.pluginFillIn', { fields: m[1] }]],
	// What Node says when a webhook or chat address cannot be reached.
	[/^getaddrinfo (?:ENOTFOUND|EAI_AGAIN) (\S+)$/, (m) => ['errors.server.hostNotFound', { host: m[1] }]],
	[/^connect ECONNREFUSED/, () => ['errors.server.connectionRefused', {}]],
	[
		/^property (\w+) should not exist$/,
		(m) => ['errors.validation.unknownField', { field: fieldLabel(m[1]) }]
	]
];

/** Our own text for a message the server is known to send as it is; null for any other (e.g. the page of a proxy). */
export function knownServerMessage(message: string): string | null {
	const trimmed = message.trim();
	return Object.hasOwn(EXACT, trimmed) ? t(EXACT[trimmed]) : null;
}

/** One server message (or several joined with ", ") in the current language. */
export function localizeServerMessage(message: string): string {
	const trimmed = message.trim();
	const exact = Object.hasOwn(EXACT, trimmed) ? EXACT[trimmed] : undefined;
	if (exact) return t(exact);
	for (const [re, make] of PATTERNS) {
		const m = re.exec(trimmed);
		if (m) {
			const [key, params] = make(m);
			return t(key, params);
		}
	}
	// "a, b, c" from joined validation errors: translate each part that we know.
	if (trimmed.includes(', ')) {
		const parts = trimmed.split(', ');
		const done = parts.map((p) => {
			const t = localizeServerMessage(p);
			return t;
		});
		return done.join(', ');
	}
	return message;
}
