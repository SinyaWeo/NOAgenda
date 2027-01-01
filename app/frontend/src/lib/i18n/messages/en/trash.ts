// Messages for the "trash" area. Keys are prefixed "trash." (see ../README.md).
export const messages = {
	'trash.title': 'Trash',
	'trash.hint':
		'Deleted tasks, projects, ideas and documents stay here until they are removed automatically. Restoring brings back everything that was deleted with them.',
	'trash.empty': 'The trash is empty.',
	'trash.loadMore': 'Show older',
	'trash.loadFailed': 'Could not load the trash.',
	'trash.type.task': 'Task',
	'trash.type.project': 'Project',
	'trash.type.idea': 'Idea',
	'trash.type.document': 'Document',
	'trash.documentOf': 'Belongs to “{title}”',
	'trash.deletedAt': 'Deleted {when}',
	'trash.untitled': 'untitled',
	'trash.deleted': 'Deleted {when} by {who}',
	'trash.purgeAt': 'Removed for good {when}',
	'trash.inTrashed': 'It belongs to “{title}”, which is in the trash too. Restore that first.',
	'trash.inTrashedUnknown': 'What it belongs to is in the trash too and has to be restored first.',
	'trash.restore': 'Restore',
	'trash.restored': 'Restored',
	'trash.restoreFailed': 'Could not restore it',
	'trash.purge': 'Delete permanently',
	'trash.purged': 'Deleted permanently',
	'trash.purgeFailed': 'Could not delete it',
	'trash.confirmPurge': 'Delete “{title}” permanently? This cannot be undone.'
} as const;
