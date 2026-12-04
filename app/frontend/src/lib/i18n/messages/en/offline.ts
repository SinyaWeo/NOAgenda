export const messages = {
	'offline.updateReady': 'A new version of the app is ready.',
	'offline.reload': 'Reload',
	'offline.banner': 'You are offline. You see what was saved on this device.',
	'offline.bannerSince': 'You are offline. You see what was saved on this device, last updated {time}.',
	'offline.pending': {
		one: '{count} change is waiting to be sent.',
		other: '{count} changes are waiting to be sent.'
	},
	'offline.queued': 'Saved on this device. It will be sent when you are back online.',
	'offline.synced': {
		one: '{count} offline change was sent.',
		other: '{count} offline changes were sent.'
	},
	'offline.syncFailed': {
		one: '{count} offline change could not be saved (the item was changed, moved or removed meanwhile).',
		other: '{count} offline changes could not be saved (the items were changed, moved or removed meanwhile).'
	},
	'offline.logoutConfirm': {
		one: '{count} change made offline has not been sent yet. Signing out deletes it.',
		other: '{count} changes made offline have not been sent yet. Signing out deletes them.'
	},
	'offline.logoutAnyway': 'Sign out anyway',
	'offline.waiting': 'Waiting to sync',
	'errors.offline': 'You are offline. This change needs a connection.'
} as const;
