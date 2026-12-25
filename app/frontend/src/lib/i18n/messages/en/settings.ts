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
		"Subscription “{name}” created. Add this address to your calendar app now, it won't be shown again:",
	'settings.calendar.copy': 'Copy address',
	'settings.calendar.copied': 'Address copied',
	'settings.calendar.open': 'Open in calendar app',
	'settings.calendar.createTitle': 'New subscription',
	'settings.calendar.name': 'Name',
	'settings.calendar.namePlaceholder': 'e.g. Work calendar',
	'settings.calendar.scope': 'Tasks',
	'settings.calendar.allTasks': 'All my tasks',
	'settings.calendar.projectGone': 'project no longer available, the calendar is empty',
	'settings.calendar.projectArchived': '{name} (archived)',
	'settings.calendar.confirmRevoke':
		'Revoke the calendar subscription “{name}”? Its address stops working for good.',
	'settings.calendar.help':
		'Open tasks with a due date appear as events: all-day ones, or at their time if they have one (overdue ones for 30 days, repeating ones with their next cycles). The calendar is read-only and calendar apps refresh it on their own schedule, often only every few hours. Anyone with the address can read these tasks: revoke it if it leaks.',
	'settings.calendar.meta': '{prefix}… · Created {created}',
	'settings.calendar.metaUsed': '{prefix}… · Created {created} · Last read {used}',
	'settings.calendar.revoke': 'Revoke',
	'settings.calendar.suspended': 'Stopped',
	'settings.calendar.suspendedHint':
		'Stopped by the password reset on {date}: the address does not work. Resume it only if you recognise it, otherwise revoke it.',
	'settings.calendar.resume': 'Resume',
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
		'In Trello open the board, then Menu → Print, export and share → Export as JSON. Lists become board columns, cards tasks, checklist items subtasks, and card comments comments. Links attached to cards go to the description; files are not imported.',
	'settings.import.help.todoist':
		'In Todoist open the project, then the project menu → Export as a template → Download CSV. Sections become board columns, indented tasks subtasks, @labels labels and notes comments.',
	'settings.import.help.vikunja':
		'In Vikunja go to Settings → Export your data, unzip the downloaded file and pick data.json from it. Projects keep their nesting and board columns; attachments are not imported.',
	'settings.import.help.csv':
		'A CSV with a header row, one task per row (separated by commas, semicolons or tabs; a text file saved from Excel works too). Recognized columns: title, description, due, start, priority (1-5 or low/medium/high/urgent), status (open / in progress / done) or completed, labels (separated by , ; or |) and column.',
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
	'settings.import.done': {
		one: 'Imported {count} task into “{name}”.',
		other: 'Imported {count} tasks into “{name}”.'
	},
	'settings.import.open': 'Open the project',
	'settings.import.detected': 'The file is a {source} export, so it was imported as one.',
	'settings.import.encoding':
		'The file was not saved as UTF-8 and was read as Central European (Windows-1250). Check that accented letters look right.',
	'settings.import.skipped.title': 'Left out or changed:',
	'settings.import.skipped.archived': 'archived items: {count}',
	'settings.import.skipped.untitled': 'rows without a title: {count}',
	'settings.import.skipped.invalidDate':
		'dates that could not be read (the tasks were kept without them): {count}',
	'settings.import.skipped.unknownRow': 'rows of an unknown kind: {count}',
	'settings.import.skipped.attachments': 'attached files: {count}',
	'settings.import.skipped.shortened': 'texts shortened because they were too long: {count}',
	'settings.import.skipped.overLimit': 'labels or comments over the limit for one task: {count}',
	'settings.import.skipped.startAfterDue': 'start dates later than the due date (left out): {count}',
	'settings.import.skipped.column':
		'tasks moved to another board column, because their status did not match the original one: {count}',
	'settings.import.skipped.ambiguousDate':
		'dates such as 05/12/2027 were read with the month first; please check them: {count}',
	'settings.import.skipped.newLabels':
		'labels left out, because one import adds at most 100 new ones: {count}',
	'settings.import.skipped.repeat': 'repeats left out, because they are not counted in whole days: {count}',
	'settings.import.skipped.endDate': 'end dates left out, because the task has a due date too: {count}',
	'settings.import.skipped.priority':
		'priorities that were not recognized (the tasks were kept without them): {count}',
	'settings.import.skipped.secondColumn':
		'values left out, because another column was used for the same thing: {count}',
	'settings.import.skipped.unknownColumn': 'columns that were not recognized: {count}',
	'settings.import.skipped.extraCells':
		'values without a column heading (a text with commas needs quotes around it): {count}',
	'settings.import.skipped.done':
		'values in the “completed” column that were not understood (they were ignored): {count}',
	'settings.import.skipped.doneLater':
		'“completed” dates that are still to come (the tasks were not marked as done): {count}',

	'settings.tokens.title': 'API Tokens',
	'settings.tokens.created': "Token “{name}” created — copy it now, it won't be shown again:",
	'settings.tokens.createTitle': 'Create New Token',
	'settings.tokens.name': 'Token Name',
	'settings.tokens.namePlaceholder': 'e.g. OpenClaw',
	'settings.tokens.nameHint':
		'Name it after the agent or tool that will use it: the activity log shows this name next to the changes it makes to projects, tasks and ideas, also to others who can see the item.',
	'settings.tokens.expiry': 'Expiry',
	'settings.tokens.access': 'Access',
	'settings.tokens.scope.read': 'Read',
	'settings.tokens.scope.add': 'Add',
	'settings.tokens.scope.write': 'Read & Write',
	'settings.tokens.scope.archive': 'Archive',
	'settings.tokens.scope.delete': 'Delete',
	'settings.tokens.scopeHint.read': 'Can only view your data.',
	'settings.tokens.scopeHint.add':
		'Can also create tasks, projects, ideas and labels, but not change or complete anything, comment, archive or delete.',
	'settings.tokens.scopeHint.write':
		'Can also change, move and complete things, and comment, but not archive or delete.',
	'settings.tokens.scopeHint.archive': 'Can also change, comment, archive and unarchive, but not delete.',
	'settings.tokens.scopeHint.delete':
		'Can do all of the above, and also move things to the trash and restore them. Choose this only if it is really needed.',
	'settings.tokens.scope.none': 'No access',
	'settings.tokens.reach': 'What the token can reach',
	'settings.tokens.reachAll': 'Everything I can',
	'settings.tokens.reachChosen': 'Only chosen projects',
	'settings.tokens.accessTo': 'Access to {name}',
	'settings.tokens.comment': 'Comment',
	'settings.tokens.commentIn': 'May comment in {name}',
	'settings.tokens.removeProject': 'Remove {name}',
	'settings.tokens.addProject': 'Add a project',
	'settings.tokens.pickProject': 'Choose a project…',
	'settings.tokens.projectGone': 'Project no longer available',
	'settings.tokens.shared': 'shared',
	'settings.tokens.sharedOption': '{name} (shared)',
	'settings.tokens.personal': 'Personal tasks and Inbox',
	'settings.tokens.ideas': 'Ideas',
	'settings.tokens.limitedHint':
		'A project includes everything below it. Add a subproject too if it should have a different access. The token finds nothing else, and it can never share anything.',
	'settings.tokens.leakWarning':
		'This token can read things only you see and write in a project other people see. An agent misled by a text it reads could copy private things there. Two separate tokens are safer.',
	'settings.tokens.editAccess': 'Edit access',
	'settings.tokens.editAccessOf': 'Edit access of {name}',
	'settings.tokens.saved': 'Access saved',
	'settings.tokens.badge.limited': 'Chosen projects',
	'settings.tokens.grant': '{name}: {access}',
	'settings.tokens.withComments': '{access}, comments',
	'settings.tokens.nothing': 'Nothing: none of its projects exists any more',
	'settings.tokens.limits':
		'API tokens can never use admin actions or account-security actions (changing your password or email, managing sessions or tokens, deleting your account), whatever access you choose. They also cannot delete anything from the trash for good, delete attachments, or edit or delete comments, because that could not be undone.',
	'settings.tokens.meta': 'Created {created} · Expires {expires}',
	'settings.tokens.metaUsed': 'Created {created} · Expires {expires} · Last used {used}',
	'settings.tokens.never': 'Never',
	'settings.tokens.empty': 'No API tokens yet. Create one above.',
	'settings.tokens.changeLimit': 'Changes per hour',
	'settings.tokens.changeLimitDefault': 'Default',
	'settings.tokens.changeLimitHint':
		'When the token makes this many changes within an hour, it is paused and you are notified. Leave it empty for the default; 0 means no limit (at most {max}).',
	'settings.tokens.changeLimitInvalid': 'Enter a whole number from 0 to {max}, or leave it empty.',
	'settings.tokens.changeLimitShown': {
		one: 'Up to {count} change an hour',
		other: 'Up to {count} changes an hour'
	},
	'settings.tokens.changeLimitNone': 'No limit on changes',
	'settings.tokens.approvals': 'Ask me before',
	'settings.tokens.approvalsHint':
		'These wait under Approvals until you approve them in the app; the agent cannot approve them itself.',
	'settings.tokens.approval.delete': 'deleting a task, project or idea',
	'settings.tokens.approval.move':
		'moving something into or out of a project, or to where more people can read it',
	'settings.tokens.approval.comment': 'commenting where other people can read it',
	'settings.tokens.approval.bulk': 'changing more than 10 tasks at once',
	'settings.tokens.approval.share': 'assigning a personal task to someone who cannot see it yet',
	'settings.tokens.approvalShort.delete': 'deleting',
	'settings.tokens.approvalShort.move': 'moving between projects',
	'settings.tokens.approvalShort.comment': 'comments others read',
	'settings.tokens.approvalShort.bulk': 'many changes at once',
	'settings.tokens.approvalShort.share': 'showing tasks to someone new',
	'settings.tokens.asksBefore': 'Asks before: {kinds}',
	'settings.tokens.asksNothing': 'Asks before nothing',
	'settings.tokens.paused': 'Paused',
	'settings.tokens.pausedHint':
		'Reached its limit of changes on {date}. It can still read. Resume it to let it change things again, or undo what it did first.',
	'settings.tokens.suspended': 'Stopped',
	'settings.tokens.suspendedHint':
		'Stopped by a password reset on {date}. It cannot read or change anything. Resume it only if you recognise it; otherwise delete it.',
	'settings.tokens.resume': 'Resume',
	'settings.tokens.resumed': 'Token resumed',
	'settings.tokens.confirmDelete':
		'Delete the token “{name}”? Whatever uses it stops working at once, and its changes can no longer be undone here.',
	'settings.tokens.undo': 'Undo changes…',
	'settings.tokens.undoOf': 'Undo changes made with {name}',
	'settings.tokens.copy': 'Copy token',
	'settings.tokens.copied': 'Token copied',
	'settings.tokens.expired': 'Expired',
	'settings.undo.title': 'Undo changes made with {name}',
	'settings.undo.unnamed': 'a deleted token',
	'settings.undo.intro':
		'What this token changed, newest first. Each change is undone as if you made it yourself, and only if no one has changed the same thing since. Undoing cannot take back what others may already have read.',
	'settings.undo.since': 'Changes from',
	'settings.undo.period.hour': 'The last hour',
	'settings.undo.period.day': 'The last 24 hours',
	'settings.undo.period.week': 'The last 7 days',
	'settings.undo.period.month': 'The last 30 days',
	'settings.undo.period.all': 'All in the activity log',
	'settings.undo.refresh': 'Check again',
	'settings.undo.empty': 'This token changed nothing in that time.',
	'settings.undo.more': 'There are more changes than listed. Undo these first, then check again.',
	'settings.undo.choose': 'Undo: {change}',
	'settings.undo.withNode': 'goes with the item it created',
	'settings.undo.kept': 'stays as it is: {fields}',
	'settings.undo.reason.changed_since': 'Left as it is: changed again since',
	'settings.undo.reason.gone': 'Left as it is: it no longer exists',
	'settings.undo.reason.in_trash': 'Left as it is: it is in the trash',
	'settings.undo.reason.already_undone': 'Already as it was',
	'settings.undo.reason.not_undoable': 'Cannot be undone here',
	'settings.undo.reason.holds_moved':
		'Left as it is: something of yours was moved into it; undo that move too',
	'settings.undo.reason.not_selected': 'Not chosen',
	'settings.undo.result.done': 'Undone',
	'settings.undo.result.skip': 'Left as it is',
	'settings.undo.result.failed': 'Could not be undone',
	'settings.undo.result.stopped': 'Not tried: too many requests at once. Check again in a minute.',
	'settings.undo.hint': 'What is undone appears in the activity log as your own change.',
	'settings.undo.run': { one: 'Undo {count} change', other: 'Undo {count} changes' },
	'settings.undo.noneChosen': 'Nothing chosen',
	'settings.undo.summary': 'Undone: {done} · left as is: {skipped} · failed: {failed} · not tried: {stopped}',
	'settings.mcp.title': 'Connect an AI agent',
	'settings.mcp.intro':
		'Agents that support MCP (OpenClaw, Claude Code and others) can work with your projects, tasks and ideas. Add this address to the agent as a “Streamable HTTP” server:',
	'settings.mcp.address': 'MCP server address',
	'settings.mcp.copied': 'Address copied',
	'settings.mcp.auth': 'The agent signs in with an API token created above, sent in this header:',
	'settings.mcp.headerValue': 'Authorization: Bearer <your token>',
	'settings.mcp.scope':
		'The agent can do only what the token’s access allows, and does it in your name. Give it no more than it needs: Read is enough for questions and overviews, and it is safer to choose only the projects it works with. What it reads is sent to the AI service the agent uses.',

	'settings.sessions.title': 'Active Sessions',
	'settings.sessions.unknownClient': 'Unknown client',
	'settings.sessions.thisDevice': 'This device',
	'settings.sessions.meta': 'Expires: {expires}',
	'settings.sessions.metaIp': 'IP: {ip} · Expires: {expires}',
	'settings.sessions.never': 'Never',
	'settings.sessions.revoke': 'Revoke',
	'settings.sessions.confirm': 'Sign out “{client}”? Whoever uses it will have to sign in again.',
	'settings.sessions.confirmCurrent': 'Sign out this device? You will have to sign in again.',
	'settings.sessions.empty': 'No active sessions.',

	'settings.avatar.hint': 'Click the photo to change it. JPG, PNG, GIF or WebP, max 2 MB.',
	'settings.avatar.upload': 'Upload new photo',
	'settings.avatar.remove': 'Remove photo',
	'settings.avatar.removed': 'Photo removed.',
	'settings.avatar.failed': 'Upload failed',
	'settings.avatar.done': 'Avatar updated.',

	'settings.export.title': 'Data Export',
	'settings.export.intro':
		'Download a copy of your data as a JSON file: your profile and settings, the projects and tasks you own, your ideas and templates, the tasks you created or were assigned in projects you can still open, your comments and labels, and your activity and text history. Passwords, tokens and secrets are never included, and attachment files are listed but not bundled. With a lot of data it can take a minute.',
	'settings.export.preparing': 'Preparing…',
	'settings.export.download': 'Download my data',
	'settings.export.done': 'Your export was downloaded.',

	'settings.webhooks.title': 'Webhooks',
	'settings.webhooks.intro':
		'Receive an HTTP POST with a JSON body when selected events happen, for the projects you can access and your personal tasks. If you set a secret, each request carries an X-NOAgenda-Signature header (sha256=HMAC of the body). The X-NOAgenda-Delivery header stays the same when a delivery is repeated, and occurredAt in the body says when the event happened, so you can recognise repeats and put events in order. A webhook that could not deliver anything for a day is switched off, and you get a notification.',
	'settings.webhooks.allEvents': 'All events',
	'settings.webhooks.test': 'Send test',
	'settings.webhooks.enable': 'Turn on again',
	'settings.webhooks.testOk': 'Test delivered (HTTP {status}).',
	'settings.webhooks.testFailed': 'Test failed: {error}',
	'settings.webhooks.statusOff': 'Switched off',
	'settings.webhooks.suspendedHint':
		'Stopped by a password reset on {date}. Check the address before turning it on again.',
	'settings.webhooks.dropped': 'Some deliveries were dropped on {date}: too many were waiting.',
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
	'settings.webhooks.confirmDelete': 'Delete the webhook to {url}?',
	'settings.webhooks.eventLine': 'Event: {event}',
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
	'settings.deletion.passwordHint':
		'If you only ever signed in through a linked account and have no password, set one first with “Forgot password” on the sign-in page.',
	'settings.section.security': 'Two-factor authentication',
	'settings.section.security.desc': 'Protect sign-in with a code from your phone',
	'settings.security.title': 'Two-factor authentication',
	'settings.security.intro':
		'With two-factor authentication on, signing in needs your password and a code from an authenticator app on your phone (for example Google Authenticator, Microsoft Authenticator, 1Password or Aegis).',
	'settings.security.statusOn': 'On since {date}',
	'settings.security.statusOff': 'Off',
	'settings.security.required':
		'Two-factor authentication is required for your account by an administrator or one of your teams, so it cannot be switched off.',
	'settings.webhooks.demo': 'Webhooks are switched off on the demo.',
	'settings.webhooks.saved': 'Webhook saved.',
	'settings.webhooks.secretKept': 'Saved. Type a new one to replace it.',
	'settings.webhooks.secretAgain':
		'For the new address, enter the signing secret again or remove the saved one.',
	'settings.webhooks.secretRemove': 'Remove the saved secret',
	'settings.webhooks.signed': 'signed',
	'settings.webhooks.editOne': 'Edit webhook {url}',
	'settings.webhooks.deleteOne': 'Delete webhook {url}',
	'settings.webhooks.pause': 'Pause',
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
	'settings.security.codesUnsaved':
		'You have not confirmed that you saved your recovery codes, and they will not be shown again. Leave this page?',
	'settings.security.codesComing':
		'New recovery codes are being made and will be shown only once, on this page. Leave it?',
	'settings.security.replace': 'Change authenticator app',
	'settings.security.replaceText':
		'To move to a new phone or another app, enter your password and a code from the app you use now (or a recovery code). The old app keeps working until you confirm the new one.',
	'settings.security.oldCode': 'Code from the current app, or a recovery code',
	'settings.security.replaceConfirm': 'Use the new app',
	'settings.security.replaced':
		'The new authenticator app is in use. The old app and the old recovery codes no longer work, and your other sessions were signed out.',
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
