import type { Message } from '../../core';
import type { messages as en } from '../en/offline';

export const messages: Record<keyof typeof en, Message> = {
	'offline.updateReady': 'Je připravená nová verze aplikace.',
	'offline.reload': 'Načíst znovu',
	'offline.banner': 'Jste offline. Vidíte, co je uložené v tomto zařízení.',
	'offline.bannerSince':
		'Jste offline. Vidíte, co je uložené v tomto zařízení, naposledy aktualizováno {time}.',
	'offline.pending': {
		one: 'Na odeslání čeká {count} změna.',
		few: 'Na odeslání čekají {count} změny.',
		many: 'Na odeslání čeká {count} změny.',
		other: 'Na odeslání čeká {count} změn.'
	},
	'offline.queued': 'Uloženo v tomto zařízení. Odešle se, až budete zase online.',
	'offline.synced': {
		one: 'Byla odeslána {count} offline změna.',
		few: 'Byly odeslány {count} offline změny.',
		many: 'Bylo odesláno {count} offline změny.',
		other: 'Bylo odesláno {count} offline změn.'
	},
	'offline.syncFailed': {
		one: '{count} offline změnu se nepodařilo uložit (položka se mezitím změnila, přesunula nebo byla odstraněna).',
		few: '{count} offline změny se nepodařilo uložit (položky se mezitím změnily, přesunuly nebo byly odstraněny).',
		many: '{count} offline změny se nepodařilo uložit (položky se mezitím změnily, přesunuly nebo byly odstraněny).',
		other:
			'{count} offline změn se nepodařilo uložit (položky se mezitím změnily, přesunuly nebo byly odstraněny).'
	},
	'offline.logoutConfirm': {
		one: '{count} změna provedená offline ještě nebyla odeslána. Odhlášením se smaže.',
		few: '{count} změny provedené offline ještě nebyly odeslány. Odhlášením se smažou.',
		many: '{count} změny provedené offline ještě nebyly odeslány. Odhlášením se smažou.',
		other: '{count} změn provedených offline ještě nebylo odesláno. Odhlášením se smažou.'
	},
	'offline.logoutAnyway': 'Přesto odhlásit',
	'offline.waiting': 'Čeká na odeslání',
	'errors.offline': 'Jste offline. Tato změna vyžaduje připojení.'
};
