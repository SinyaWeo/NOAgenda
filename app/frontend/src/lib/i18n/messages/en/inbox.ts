// Messages for the "inbox" area (Inbox page and the dashboard preview). Keys are prefixed "inbox." (see ../README.md).
export const messages = {
	'inbox.title': 'Inbox',
	'inbox.subtitle':
		'Tasks and ideas you added without a project. Sort them: move one into a project, finish it, or mark it as sorted.',
	'inbox.empty': 'Your Inbox is empty.',
	'inbox.loadFailed': 'Could not load your Inbox.',
	'inbox.saveFailed': 'Could not save the change',
	'inbox.kind.task': 'Task',
	'inbox.kind.idea': 'Idea',
	'inbox.complete': 'Mark as done',
	'inbox.sorted': 'Mark as sorted',
	'inbox.sortedDone': 'Taken out of the Inbox',
	'inbox.moveTo': 'Move to project',
	'inbox.moved': 'Moved to {project}',
	'inbox.noProjects': 'No projects to move to',
	'inbox.showAll': 'Show all ({count})'
} as const;
