// Messages for the "settings" area. Keys are prefixed "settings." (see ../README.md).
export const messages = {
	'settings.title': 'Settings',
	'settings.back': 'Back',
	'settings.section.profile': 'Profile',
	'settings.section.profile.desc': 'Name, photo, email, password and preferences',
	'settings.profile.title': 'Profile',
	'settings.admin': 'Admin',
	'settings.quotes.title': 'Quotes',
	'settings.quotes.desc': 'Manage motivational quotes',

	'settings.section.apiTokens': 'API Tokens',
	'settings.section.apiTokens.desc': 'Manage personal access tokens',
	'settings.section.sessions': 'Active Sessions',
	'settings.section.sessions.desc': 'View and revoke sessions',
	'settings.section.webhooks': 'Webhooks',
	'settings.section.webhooks.desc': 'Configure outgoing webhooks',
	'settings.section.channels': 'Notification channels',
	'settings.section.channels.desc': 'Get your notifications in a chat too',
	'settings.section.dataExport': 'Data Export',
	'settings.section.dataExport.desc': 'Download your data',
	'settings.section.deletion': 'Account Deletion',
	'settings.section.deletion.desc': 'Permanently delete your account',

	'settings.general.displayName': 'Display Name',

	'settings.email.intro':
		"A confirmation link will be sent to the new address. You'll need to verify it before the change takes effect.",
	'settings.email.newEmail': 'New Email Address',
	'settings.email.currentPassword': 'Current Password',
	'settings.email.sending': 'Sending…',
	'settings.email.submit': 'Update Email',
	'settings.email.sent':
		'We sent a confirmation link to {email}. Your address changes once you open it (within 24 hours).',
	'settings.email.changed': 'Email updated.',
	'settings.email.pending': 'Waiting for confirmation: {email}',
	'settings.email.cancelPending': 'Cancel change',
	'settings.email.cancelled': 'The email change was cancelled.',

	'settings.password.title': 'Change Password',
	'settings.password.show': 'Show passwords',
	'settings.password.current': 'Current Password',
	'settings.password.new': 'New Password',
	'settings.password.min': '(min 8 characters)',
	'settings.password.confirm': 'Confirm New Password',
	'settings.password.mismatch': 'Passwords do not match',
	'settings.password.updating': 'Updating…',
	'settings.password.submit': 'Update Password',
	'settings.password.done': 'Password updated.',

	'settings.section.calendar': 'Calendar subscriptions',
	'settings.section.calendar.desc': 'See your tasks in Google Calendar, Outlook or Apple Calendar',
	'settings.calendar.title': 'Calendar subscriptions',
	'settings.calendar.created':
		"Subscription created. Add this address to your calendar app now, it won't be shown again:",
	'settings.calendar.copy': 'Copy address',
	'settings.calendar.copied': 'Address copied',
	'settings.calendar.open': 'Open in calendar app',
	'settings.calendar.createTitle': 'New subscription',
	'settings.calendar.name': 'Name',
	'settings.calendar.namePlaceholder': 'e.g. Work calendar',
	'settings.calendar.scope': 'Tasks',
	'settings.calendar.allTasks': 'All my tasks',
	'settings.calendar.help':
		'Open tasks with a due date appear as all-day events (overdue ones for 30 days, repeating ones with their next cycles). The calendar is read-only and calendar apps refresh it on their own schedule, often only every few hours. Anyone with the address can read these tasks: revoke it if it leaks.',
	'settings.calendar.meta': '{prefix}… · Created {created}',
	'settings.calendar.metaUsed': '{prefix}… · Created {created} · Last read {used}',
	'settings.calendar.revoke': 'Revoke',
	'settings.calendar.empty': 'No calendar subscriptions yet. Create one above.',

	'settings.section.shareLinks': 'Public links',
	'settings.section.shareLinks.desc': 'Projects and tasks you shared by a link that works without an account',
	'settings.shareLinks.title': 'Public links',
	'settings.shareLinks.help':
		'Links you created to show a project or task read-only to people without an account. Create new ones from the project’s settings or the task’s page.',
	'settings.shareLinks.empty': 'You have not shared anything by a public link.',

	'settings.section.import': 'Import',
	'settings.section.import.desc': 'Bring your projects over from Trello, Todoist, Vikunja or a spreadsheet',
	'settings.import.title': 'Import',
	'settings.import.source': 'Import from',
	'settings.import.source.trello': 'Trello (board JSON)',
	'settings.import.source.todoist': 'Todoist (project CSV)',
	'settings.import.source.vikunja': 'Vikunja (data.json)',
	'settings.import.source.csv': 'Spreadsheet (CSV)',
	'settings.import.help.trello':
		'In Trello open the board, then Menu → Print, export and share → Export as JSON. Lists become board columns, cards tasks, checklist items subtasks, and card comments comments.',
	'settings.import.help.todoist':
		'In Todoist open the project, then the project menu → Export as a template → Download CSV. Sections become board columns, indented tasks subtasks, @labels labels and notes comments.',
	'settings.import.help.vikunja':
		'In Vikunja go to Settings → Export your data, unzip the downloaded file and pick data.json from it. Projects keep their nesting; attachments are not imported.',
	'settings.import.help.csv':
		'A CSV with a header row, one task per row (comma or semicolon separated). Recognized columns: title, description, due, start, priority (1-5 or low/medium/high/urgent), status (open / in progress / done), labels (separated by , ; or |) and column.',
	'settings.import.file': 'File',
	'settings.import.name': 'Project name',
	'settings.import.namePlaceholder': 'Default: the name in the export or the file name',
	'settings.import.parent': 'Place it',
	'settings.import.topLevel': 'As a new top-level project',
	'settings.import.notes':
		'Everything goes into one new project that only you can see until you share it. Every task is assigned to you; labels are matched to yours by name or created. Comments are added under your name.',
	'settings.import.submit': 'Import',
	'settings.import.importing': 'Importing…',
	'settings.import.failed': 'The import failed',
	'settings.import.done': 'Imported {tasks} tasks into “{name}”.',
	'settings.import.open': 'Open the project',
	'settings.import.detected': 'The file is a {source} export, so it was imported as one.',
	'settings.import.encoding':
		'The file was not saved as UTF-8 and was read as Central European (Windows-1250). Check that accented letters look right.',
	'settings.import.skipped.title': 'Not imported:',
	'settings.import.skipped.archived': 'archived items: {count}',
	'settings.import.skipped.untitled': 'rows without a title: {count}',
	'settings.import.skipped.invalidDate':
		'dates that could not be read (the tasks were kept without them): {count}',
	'settings.import.skipped.unknownRow': 'rows of an unknown kind: {count}',

	'settings.tokens.title': 'API Tokens',
	'settings.tokens.created': "Token created — copy it now, it won't be shown again:",
	'settings.tokens.createTitle': 'Create New Token',
	'settings.tokens.name': 'Token Name',
	'settings.tokens.namePlaceholder': 'e.g. OpenClaw',
	'settings.tokens.nameHint':
		'Name it after the agent or tool that will use it: the activity log shows this name with every change it makes, also to others who can see the item.',
	'settings.tokens.expiry': 'Expiry',
	'settings.tokens.access': 'Access',
	'settings.tokens.scope.read': 'Read only (can only view data)',
	'settings.tokens.scope.write': 'Read & write',
	'settings.tokens.badge.read': 'Read only',
	'settings.tokens.badge.write': 'Read & write',
	'settings.tokens.limits':
		'API tokens can never use admin actions or account-security actions (changing your password or email, managing sessions or tokens, deleting your account), whatever access you choose. They also cannot delete anything from the trash for good, delete attachments, or edit or delete comments, because that could not be undone.',
	'settings.tokens.meta': 'Created {created} · Expires {expires}',
	'settings.tokens.metaUsed': 'Created {created} · Expires {expires} · Last used {used}',
	'settings.tokens.never': 'Never',
	'settings.tokens.empty': 'No API tokens yet. Create one above.',
	'settings.mcp.title': 'Connect an AI agent',
	'settings.mcp.intro':
		'Agents that support MCP (OpenClaw, Claude Code and others) can work with your projects, tasks and ideas. Add this address to the agent as a “Streamable HTTP” server:',
	'settings.mcp.address': 'MCP server address',
	'settings.mcp.copied': 'Address copied',
	'settings.mcp.auth': 'The agent signs in with an API token created above, sent in this header:',
	'settings.mcp.headerValue': 'Authorization: Bearer <your token>',
	'settings.mcp.scope':
		'With a read-only token the agent can only look. With a read & write token it can also change things in your name, including moving tasks to the trash. What it reads is sent to the AI service the agent uses.',

	'settings.sessions.title': 'Active Sessions',
	'settings.sessions.unknownClient': 'Unknown client',
	'settings.sessions.thisDevice': 'This device',
	'settings.sessions.meta': 'Expires: {expires}',
	'settings.sessions.metaIp': 'IP: {ip} · Expires: {expires}',
	'settings.sessions.never': 'Never',
	'settings.sessions.revoke': 'Revoke',
	'settings.sessions.empty': 'No active sessions.',

	'settings.avatar.hint': 'Click the photo to change it. JPG, PNG, GIF or WebP, max 5 MB.',
	'settings.avatar.upload': 'Upload new photo',
	'settings.avatar.failed': 'Upload failed',
	'settings.avatar.done': 'Avatar updated.',

	'settings.export.title': 'Data Export',
	'settings.export.intro':
		'Download a complete copy of your data as a JSON file: your profile, the projects and tasks you own, your comments, labels, teams, filters and settings. Passwords, tokens and secrets are never included, and attachment files are listed but not bundled.',
	'settings.export.preparing': 'Preparing…',
	'settings.export.download': 'Download my data',
	'settings.export.done': 'Your export was downloaded.',

	'settings.webhooks.title': 'Webhooks',
	'settings.webhooks.intro':
		'Receive an HTTP POST with a JSON body when selected events happen, for the projects you can access and your personal tasks. If you set a secret, each request carries an X-NOAgenda-Signature header (sha256=HMAC of the body). A webhook is switched off after 20 failed deliveries in a row.',
	'settings.webhooks.allEvents': 'All events',
	'settings.webhooks.test': 'Send test',
	'settings.webhooks.enable': 'Turn on again',
	'settings.webhooks.testOk': 'Test delivered (HTTP {status}).',
	'settings.webhooks.testFailed': 'Test failed: {error}',
	'settings.webhooks.statusOff': 'Switched off',
	'settings.webhooks.statusFailed': 'Last delivery failed',
	'settings.webhooks.statusNever': 'Nothing delivered yet',
	'settings.webhooks.addTitle': 'Add Webhook',
	'settings.webhooks.url': 'URL',
	'settings.webhooks.event': 'Event',
	'settings.webhooks.secret': 'Secret',
	'settings.webhooks.secretPlaceholder': 'HMAC signing secret',
	'settings.webhooks.creating': 'Creating…',
	'settings.webhooks.create': 'Create Webhook',
	'settings.webhooks.created': 'Webhook created.',
	'settings.webhooks.confirmDelete': 'Delete this webhook?',
	'settings.webhooks.eventLine': 'Event: {event} · {state}',
	'settings.webhooks.active': 'Active',
	'settings.webhooks.inactive': 'Inactive',
	'settings.webhooks.empty': 'No webhooks configured yet.',

	'settings.deletion.title': 'Account Deletion',
	'settings.deletion.needPassword': 'Enter your password to confirm.',
	'settings.deletion.confirm': {
		one: 'Delete your account? After {count} day your account and the projects you own will be permanently removed. You can cancel until then.',
		other:
			'Delete your account? After {count} days your account and the projects you own will be permanently removed. You can cancel until then.'
	},
	'settings.deletion.scheduled':
		'Deletion scheduled for {date}. You can still sign in and cancel until then.',
	'settings.deletion.cancelled': 'Deletion request cancelled. Your account stays as it is.',
	'settings.deletion.banner':
		'Your account is scheduled for deletion on {date}. You can still sign in and cancel until then.',
	'settings.deletion.warning': 'This will permanently delete your account',
	'settings.deletion.details': {
		one: "After a {count}-day grace period your account and the projects you own (with their tasks, comments and attachments), your labels, teams, filters and settings are permanently removed. Projects shared with you are not affected; tasks you created in other people's projects stay there without your name. Download a copy first under {link}.",
		other:
			"After a {count}-day grace period your account and the projects you own (with their tasks, comments and attachments), your labels, teams, filters and settings are permanently removed. Projects shared with you are not affected; tasks you created in other people's projects stay there without your name. Download a copy first under {link}."
	},
	'settings.deletion.confirmPassword': 'Confirm with your password',
	'settings.deletion.cancelRequest': 'Cancel Deletion Request',
	'settings.deletion.processing': 'Processing…',
	'settings.deletion.request': 'Request Account Deletion',
	'settings.section.security': 'Two-factor authentication',
	'settings.section.security.desc': 'Protect sign-in with a code from your phone',
	'settings.security.title': 'Two-factor authentication',
	'settings.security.intro':
		'With two-factor authentication on, signing in needs your password and a code from an authenticator app on your phone (for example Google Authenticator, Microsoft Authenticator, 1Password or Aegis).',
	'settings.security.statusOn': 'On since {date}',
	'settings.security.statusOff': 'Off',
	'settings.security.required':
		'Two-factor authentication is required for your account by an administrator or one of your teams, so it cannot be switched off.',
	'settings.security.demo':
		'Two-factor authentication cannot be set up on the demo: its accounts are shared.',
	'settings.security.recoveryLeft': 'Unused recovery codes: {count}',
	'settings.security.recoveryLow': 'You are running out of recovery codes. Make new ones.',
	'settings.security.start': 'Set up two-factor authentication',
	'settings.security.passwordStep': 'Enter your password to start.',
	'settings.security.continue': 'Continue',
	'settings.security.scan':
		'Scan this QR code with your authenticator app, then enter the 6-digit code it shows.',
	'settings.security.manual': 'Cannot scan it? Enter this key in the app instead:',
	'settings.security.qrLabel': 'QR code for the authenticator app',
	'settings.security.enable': 'Turn on',
	'settings.security.enabled': 'Two-factor authentication is on. Your other sessions were signed out.',
	'settings.security.codesTitle': 'Your recovery codes',
	'settings.security.codesText':
		'Keep these somewhere safe, for example in a password manager. If you lose your phone, each code lets you sign in once. They will not be shown again.',
	'settings.security.copy': 'Copy',
	'settings.security.copied': 'Recovery codes copied',
	'settings.security.download': 'Download',
	'settings.security.saved': 'I have saved them',
	'settings.security.regenerate': 'Make new recovery codes',
	'settings.security.regenerateText':
		'Enter a code from your authenticator app. Your old recovery codes stop working.',
	'settings.security.disable': 'Turn off',
	'settings.security.disableText':
		'Enter your password and a code from your authenticator app (or a recovery code).',
	'settings.security.disabled': 'Two-factor authentication is off.',
	'settings.security.gateTitle': 'Set up two-factor authentication',
	'settings.security.gateText':
		'Your account must use two-factor authentication (required by an administrator or one of your teams). Set it up to continue.',
	'settings.security.signOut': 'Sign out',
	'settings.security.fileHeading': '{app} recovery codes for {username}',
	'settings.identities.title': 'Linked sign-in accounts',
	'settings.identities.intro':
		'Sign in with an account at one of these providers instead of your password. Its email address does not have to match yours.',
	'settings.identities.none': 'No account is linked yet.',
	'settings.identities.link': 'Link {provider}',
	'settings.identities.linked': '{provider} account linked',
	'settings.identities.unlink': 'Unlink',
	'settings.identities.unlinked': '{provider} account unlinked',
	'settings.identities.confirmUnlink':
		'Unlink your {provider} account? You will no longer be able to sign in with it.',
	'settings.identities.lastUsed': 'last used {date}',
	'settings.identities.linkedOn': 'linked {date}',
	'settings.identities.unknownProvider': 'Removed provider',
	'settings.identities.passwordHint':
		'Your password keeps working. If you have never set one, use “Forgot password?” on the sign-in page.'
} as const;
