// Messages for the "share" area (public read-only share links and the page they open). Keys are prefixed "share." (see ../README.md).
export const messages = {
	'share.button': 'Public link',
	'share.title': 'Public link',
	'share.item.project': 'project',
	'share.item.task': 'task',
	'share.intro':
		'Anyone with the link can see this {item} and everything in it, read-only and without signing in. Comments, attachments, labels and people are not shown, and later changes show up right away.',
	'share.notOwner': 'Only the owner of this {item} can share it by a public link.',
	'share.disabled':
		'Public links are turned off by the administrator. Existing links do not work until they are turned on again.',
	'share.expiry': 'Expires after (optional)',
	'share.expiryHint': 'The link stops working at the end of this day.',
	'share.create': 'Create link',
	'share.archived':
		'This item is archived, so no new public link can be made. Existing links below can still be revoked.',
	'share.confirm.multiUser':
		'Anyone who gets this link will see this {item} and everything in it, without signing in. Create it only if your organization’s rules allow sharing this content outside the app. Creating the link is recorded in the activity log under your name.',
	'share.confirm.singleUser':
		'Anyone who gets this link will see this {item} and everything in it, without signing in. Create it only if this content may be made public (for example, it holds no personal or confidential data). Creating the link is recorded in the activity log.',
	'share.confirm.accept': 'Create public link',
	'share.created': 'Link created. Copy it now, it won’t be shown again:',
	'share.copy': 'Copy link',
	'share.copied': 'Link copied',
	'share.meta': '{prefix}… · Created {created}',
	'share.expires': 'Expires {date}',
	'share.expired': 'Expired {date}',
	'share.noExpiry': 'No expiry',
	'share.used': 'Last opened {date}',
	'share.neverUsed': 'Not opened yet',
	'share.inactive': 'Not working: its creator no longer owns this item',
	'share.revoke': 'Revoke',
	'share.revokeConfirm': 'Revoke this link? Anyone using it loses access at once.',
	'share.revoked': 'Link revoked',
	'share.empty': 'No public links yet.',
	'share.page.badge': 'Shared read-only',
	'share.page.notFound': 'This link does not work. It may have expired or been revoked.',
	'share.page.expires': 'This link works until {date}.',
	'share.page.truncated': 'Only part of it is shown: it is too large.',
	'share.page.progress': '{done} of {total} tasks done',
	'share.page.start': 'Start',
	'share.page.due': 'Due',
	'share.page.archived': 'Archived',
	'share.page.empty': 'Nothing in it yet.',
	'share.page.description': 'Description',
	'share.page.priority': 'Priority: {priority}',
	'share.page.footer': 'Shared from {app}'
} as const;
