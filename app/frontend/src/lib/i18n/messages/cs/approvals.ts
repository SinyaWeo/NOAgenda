// Messages for the "approvals" area. Keys are prefixed "approvals." (see ../README.md).
export const messages = {
	'approvals.title': 'Schvalování',
	'approvals.hint':
		'Vaše API tokeny (AI agenti a skripty) žádají o tyto kroky. Zatím se nic nestalo: schvalte, co chcete, zbytek zamítněte. Žádosti bez odpovědi po 24 hodinách vyprší.',
	'approvals.none': 'Nic nečeká na vaše schválení.',
	'approvals.loadFailed': 'Schvalování se nepodařilo načíst.',
	'approvals.answered': 'Vyřízené',
	'approvals.kind.delete': 'Smazat',
	'approvals.kind.move': 'Přesunout',
	'approvals.kind.comment': 'Komentovat',
	'approvals.kind.bulk': {
		one: 'Změnit {count} úkol',
		few: 'Změnit {count} úkoly',
		many: 'Změnit {count} úkolu',
		other: 'Změnit {count} úkolů'
	},
	'approvals.kind.share': 'Přiřadit',
	'approvals.type.task': 'úkol',
	'approvals.type.project': 'projekt',
	'approvals.type.idea': 'nápad',
	'approvals.below': {
		one: 'Spolu s {count} úkolem nebo podprojektem pod ním',
		few: 'Spolu s {count} úkoly a podprojekty pod ním',
		many: 'Spolu s {count} úkolu a podprojektu pod ním',
		other: 'Spolu s {count} úkoly a podprojekty pod ním'
	},
	'approvals.person': 'Komu: {person}. Zatím to nevidí, potom to bude moci číst i měnit',
	'approvals.fromTo': 'Z: {from}, do: {to}',
	'approvals.to': 'Do: {to}',
	'approvals.personal': 'vaše osobní úkoly (mimo projekty)',
	'approvals.audience': {
		one: 'Tam to uvidí {count} další člověk',
		few: 'Tam to uvidí {count} další lidé',
		many: 'Tam to uvidí {count} dalšího člověka',
		other: 'Tam to uvidí {count} dalších lidí'
	},
	'approvals.noAudience': 'Tam to nikdo jiný neuvidí',
	'approvals.dates': 'z {from} na {to}',
	'approvals.noDate': 'bez data',
	'approvals.token': '{token} (váš API token)',
	'approvals.tokenUnnamed': 'Jeden z vašich API tokenů',
	'approvals.asked': 'Žádá {token} {when} · vyprší {until}',
	'approvals.changedSince':
		'To, čeho se týká, se mezitím změnilo, takže to už nelze schválit. Zamítněte to; agent se může zeptat znovu.',
	'approvals.reason': 'Důvod zamítnutí (nepovinný, agent ho uvidí)',
	'approvals.approve': 'Schválit',
	'approvals.reject': 'Zamítnout',
	'approvals.approved': 'Schváleno a provedeno',
	'approvals.rejected': 'Zamítnuto',
	'approvals.failedToast': 'Schváleno, ale nepodařilo se to provést: {message}',
	'approvals.answerFailed': 'Odpověď se nepodařilo uložit',
	'approvals.because': 'Důvod: {reason}',
	'approvals.status.pending': 'Čeká',
	'approvals.status.running': 'Probíhá',
	'approvals.status.done': 'Provedeno',
	'approvals.status.failed': 'Selhalo',
	'approvals.status.rejected': 'Zamítnuto',
	'approvals.status.expired': 'Vypršelo'
} as const;
