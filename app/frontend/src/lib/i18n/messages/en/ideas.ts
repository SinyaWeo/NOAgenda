// Messages for the "ideas" area. Keys are prefixed "ideas." (see ../README.md).
export const messages = {
	'ideas.title': 'Ideas',
	'ideas.subtitle':
		'Private notes and ideas. Only you see them, unless you share one with a team. Tick one off when it is done.',
	'ideas.newPlaceholder': 'Write down an idea…',
	'ideas.project': 'Project',
	'ideas.noProject': 'No project',
	'ideas.add': '+ Add idea',
	'ideas.adding': 'Adding…',
	'ideas.empty': 'No ideas yet. Write the first one above.',
	'ideas.confirmDelete': 'Move this idea to the trash?',
	'ideas.sharedBy': 'Shared by {name}',
	'ideas.share': 'Share',
	'ideas.shareWith': 'Share with teams',
	'ideas.noTeams': 'You are not a member of any team.',
	'ideas.done': 'Done',
	'ideas.showCompleted': 'Show completed ({count})',
	'ideas.hideCompleted': 'Hide completed ({count})',
	'ideas.convert': 'Convert',
	'ideas.convertTo.task': 'Convert to Task',
	'ideas.convertTo.project': 'Convert to Project',
	'ideas.converted.task': 'Idea converted to a task',
	'ideas.converted.project': 'Idea converted to a project',
	'ideas.convertFailed': 'Could not convert the idea',
	'ideas.saveFailed': 'Could not save the idea',
	'ideas.sharedWithCount': {
		one: 'Shared with {count} team',
		other: 'Shared with {count} teams'
	}
} as const;
