// Messages for the "dashboard" area (dashboard page and the Upcoming page). Keys are prefixed "dashboard." (see ../README.md).
export const messages = {
	'dashboard.loadFailed': 'Could not load your dashboard.',
	'dashboard.stat.inbox': 'Inbox',
	'dashboard.stat.projects': 'Projects',
	'dashboard.stat.upcoming': 'Upcoming',
	'dashboard.stat.overdue': 'Overdue',
	'dashboard.quickAdd.title': 'Quick Add',
	'dashboard.quickAdd.hint':
		'Add as Task (Ctrl+Enter) makes one task; with several lines, the first is its title and the whole text (first line included) its description. Add as Tasks makes one task per line, Add as Idea keeps the whole text as one idea. Without +Project it goes to your Inbox.',
	'dashboard.quickAdd.syntaxTitle': 'Shortcuts',
	'dashboard.quickAdd.syntax':
		'Dates: today, tomorrow, friday, next week, in 3 days, 24.12., 2026-12-24, time 14:00 or 3pm\nPriority: !1 (low) … !5 (do now)\nRepeat: daily, every week, every 2 months, every monday\nLabel: #label, project: +Project (quotes for spaces: #"deep work")\nCzech works too (zítra, v pátek, za týden, každý měsíc). Start a word with \\ to keep it as text.\nType !, # or + to pick from a list.',
	'dashboard.quickAdd.suggest.priorities': 'Priorities',
	'dashboard.quickAdd.suggest.projects': 'Projects',
	'dashboard.quickAdd.suggest.labels': 'Labels',
	'dashboard.quickAdd.placeholder': 'Tasks, ideas, notes… (one task per line)',
	'dashboard.quickAdd.previewTitle': 'As tasks:',
	'dashboard.quickAdd.adding': 'Adding…',
	'dashboard.quickAdd.addTask': 'Add as Task',
	'dashboard.quickAdd.addSingleTask': 'Add as single Task',
	'dashboard.quickAdd.addTasks': 'Add as Tasks',
	'dashboard.quickAdd.shortcut': 'Ctrl+Enter (⌘+Enter on a Mac)',
	'dashboard.quickAdd.addedToInbox': 'Added to your Inbox',
	'dashboard.quickAdd.added': 'Added',
	'dashboard.quickAdd.addIdea': 'Add as Idea',
	'dashboard.quickAdd.ideaAdded': 'Idea added',
	'dashboard.quickAdd.ideaFailed': 'Could not add the idea',
	'dashboard.quickAdd.lineTooLong': 'A task title can have at most {max} characters.',
	'dashboard.quickAdd.failed': 'Could not add the task',
	'dashboard.overdue.title': 'Overdue',
	'dashboard.upcomingTasks.title': 'Upcoming Tasks',
	'dashboard.viewAll': 'View all',
	'dashboard.recentProjects.title': 'Recent Projects',
	'dashboard.recentProjects.empty': 'No projects yet. {link}.',
	'dashboard.recentProjects.create': 'Create one',

	'dashboard.upcoming.title': 'Upcoming Tasks'
} as const;
