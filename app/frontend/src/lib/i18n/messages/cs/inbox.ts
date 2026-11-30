import type { Message } from '../../core';
import type { messages as en } from '../en/inbox';

// Messages for the "inbox" area (Inbox page and the dashboard preview). Keys are prefixed "inbox." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'inbox.title': 'Příchozí',
	'inbox.subtitle':
		'Úkoly a nápady přidané bez projektu. Roztřiďte je: přesuňte do projektu, dokončete, nebo označte jako roztříděné.',
	'inbox.empty': 'Příchozí jsou prázdné.',
	'inbox.loadFailed': 'Příchozí se nepodařilo načíst.',
	'inbox.saveFailed': 'Změnu se nepodařilo uložit',
	'inbox.kind.task': 'Úkol',
	'inbox.kind.idea': 'Nápad',
	'inbox.complete': 'Označit jako hotové',
	'inbox.sorted': 'Označit jako roztříděné',
	'inbox.sortedDone': 'Odebráno z Příchozích',
	'inbox.moveTo': 'Přesunout do projektu',
	'inbox.moved': 'Přesunuto do {project}',
	'inbox.noProjects': 'Žádný projekt, kam přesunout',
	'inbox.showAll': 'Zobrazit vše ({count})'
};
