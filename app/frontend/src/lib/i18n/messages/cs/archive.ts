import type { Message } from '../../core';
import type { messages as en } from '../en/archive';

// Messages for the "archive" area. Keys are prefixed "archive." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'archive.title': 'Archiv',
	'archive.hint':
		'Archivované úkoly a projekty jsou skryté ze seznamů a jen pro čtení, včetně všeho, co obsahují. Po obnovení s nimi můžete znovu pracovat.',
	'archive.empty': 'Nic není archivováno.',
	'archive.loadFailed': 'Archiv se nepodařilo načíst.',
	'archive.type.task': 'Úkol',
	'archive.type.project': 'Projekt',
	'archive.untitled': 'bez názvu',
	'archive.open': 'Otevřít',
	'archive.restore': 'Obnovit',
	'archive.restored': 'Obnoveno',
	'archive.restoreFailed': 'Obnovení se nepodařilo',
	'archive.showArchived': 'Zobrazit archivované',
	'archive.marker': 'Archivováno',
	'archive.notice.task':
		'Tento úkol je archivovaný: je jen pro čtení a skrytý ze seznamů. Chcete-li ho měnit, obnovte ho.',
	'archive.notice.project':
		'Tento projekt je archivovaný: on i vše v něm je jen pro čtení a skryté ze seznamů. Chcete-li ho měnit, obnovte ho.',
	'archive.notice.insideProject':
		'Tato položka je v archivovaném projektu „{title}“, a proto je jen pro čtení. Chcete-li ji měnit, obnovte ten projekt.',
	'archive.notice.insideTask':
		'Tato položka patří k archivovanému úkolu „{title}“, a proto je jen pro čtení. Chcete-li ji měnit, obnovte ten úkol.',
	'archive.notice.openRoot': 'Přejít na „{title}“'
} as const;
