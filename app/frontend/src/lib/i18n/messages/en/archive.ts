// Messages for the "archive" area. Keys are prefixed "archive." (see ../README.md).
export const messages = {
	'archive.title': 'Archive',
	'archive.hint':
		'Archived tasks and projects are hidden from lists and read-only, together with everything inside them. Restore one to work on it again.',
	'archive.empty': 'Nothing is archived.',
	'archive.loadFailed': 'Could not load the archive.',
	'archive.type.task': 'Task',
	'archive.type.project': 'Project',
	'archive.untitled': 'untitled',
	'archive.open': 'Open',
	'archive.restore': 'Restore',
	'archive.restored': 'Restored',
	'archive.restoreFailed': 'Could not restore it',
	'archive.showArchived': 'Show archived',
	'archive.marker': 'Archived',
	'archive.notice.task':
		'This task is archived: it is read-only and hidden from lists. Restore it to make changes.',
	'archive.notice.project':
		'This project is archived: it and everything in it are read-only and hidden from lists. Restore it to make changes.',
	'archive.notice.insideProject':
		'This is inside the archived project “{title}”, so it is read-only. Restore that project to make changes.',
	'archive.notice.insideTask':
		'This is part of the archived task “{title}”, so it is read-only. Restore that task to make changes.',
	'archive.notice.openRoot': 'Go to “{title}”'
} as const;
