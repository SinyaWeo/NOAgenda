// Messages for the "approvals" area. Keys are prefixed "approvals." (see ../README.md).
export const messages = {
	'approvals.title': 'Approvals',
	'approvals.hint':
		'Your API tokens (AI agents and scripts) asked to do these things. Nothing has been done yet: approve what you want, reject the rest. Unanswered requests expire after 24 hours.',
	'approvals.none': 'Nothing is waiting for your approval.',
	'approvals.loadFailed': 'Could not load the approvals.',
	'approvals.answered': 'Answered',
	'approvals.kind.delete': 'Delete',
	'approvals.kind.move': 'Move',
	'approvals.kind.comment': 'Comment on',
	'approvals.kind.bulk': { one: 'Change {count} task', other: 'Change {count} tasks' },
	'approvals.kind.share': 'Assign',
	'approvals.type.task': 'task',
	'approvals.type.project': 'project',
	'approvals.type.idea': 'idea',
	'approvals.type.document': 'document',
	'approvals.documentOf': 'It belongs to: {title}',
	'approvals.below': {
		one: 'Together with {count} task or subproject below it',
		other: 'Together with {count} tasks and subprojects below it'
	},
	'approvals.person': 'To {person}, who cannot see it yet and will be able to read and change it',
	'approvals.fromTo': 'From {from} to {to}',
	'approvals.to': 'To {to}',
	'approvals.personal': 'your personal tasks (outside any project)',
	'approvals.audience': {
		one: 'There {count} other person can see it',
		other: 'There {count} other people can see it'
	},
	'approvals.noAudience': 'Nobody else can see it there',
	'approvals.dates': 'from {from} to {to}',
	'approvals.noDate': 'no date',
	'approvals.token': '{token} (your API token)',
	'approvals.tokenUnnamed': 'An API token of yours',
	'approvals.asked': 'Asked by {token} {when} · expires {until}',
	'approvals.changedSince':
		'Something it is about has changed since it was asked, so it can no longer be approved. Reject it; the agent can ask again.',
	'approvals.reason': 'Reason for rejecting (optional, the agent sees it)',
	'approvals.approve': 'Approve',
	'approvals.reject': 'Reject',
	'approvals.approved': 'Approved and done',
	'approvals.rejected': 'Rejected',
	'approvals.failedToast': 'Approved, but it could not be done: {message}',
	'approvals.answerFailed': 'Could not answer it',
	'approvals.because': 'Reason: {reason}',
	'approvals.status.pending': 'Waiting',
	'approvals.status.running': 'In progress',
	'approvals.status.done': 'Done',
	'approvals.status.failed': 'Failed',
	'approvals.status.rejected': 'Rejected',
	'approvals.status.expired': 'Expired'
} as const;
