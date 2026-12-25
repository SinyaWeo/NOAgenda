import type { Message } from '../../core';
import type { messages as en } from '../en/inbox';

// Messages for the "inbox" area (Inbox page and the dashboard preview). Keys are prefixed "inbox." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'inbox.title': 'Příchozí',
	'inbox.subtitle':
		'Sem se dostane vše, co zapíšete bez projektu. Každou položku přesuňte do projektu, ponechte jako osobní úkol či nápad, nebo ji označte jako hotovou. Nic se neztratí: ponechané položky najdete v Úkolech a Nápadech.',
	'inbox.empty': 'Příchozí jsou prázdné.',
	'inbox.loadFailed': 'Příchozí se nepodařilo načíst.',
	'inbox.saveFailed': 'Změnu se nepodařilo uložit',
	'inbox.kind.task': 'Úkol',
	'inbox.kind.idea': 'Nápad',
	'inbox.moveTo': 'Přesunout do projektu',
	'inbox.moveHint': 'Opustí Příchozí a přesune se do vybraného projektu',
	'inbox.moved': 'Přesunuto do projektu {project}',
	'inbox.searchProjects': 'Hledat projekty',
	'inbox.noProjects': 'Žádný projekt, kam přesunout',
	'inbox.noMatch': 'Žádný odpovídající projekt',
	'inbox.more': 'Další akce',
	'inbox.keepTask': 'Ponechat jako osobní úkol',
	'inbox.keepTaskHint': 'Opustí Příchozí, zůstane ve vašich Úkolech bez projektu',
	'inbox.keptTask': 'Ponecháno jako osobní úkol: najdete ho v Úkolech',
	'inbox.keepIdea': 'Ponechat v Nápadech',
	'inbox.keepIdeaHint': 'Opustí Příchozí, zůstane na stránce Nápady',
	'inbox.keptIdea': 'Ponecháno v Nápadech',
	'inbox.complete': 'Označit jako hotové',
	'inbox.doneHint': 'Opustí Příchozí jako dokončené',
	'inbox.markedDone': 'Označeno jako hotové',
	'inbox.convertHint.task': 'Stane se úkolem, který zůstane v Příchozích',
	'inbox.convertHint.project': 'Stane se vaším novým samostatným projektem',
	'inbox.open': 'Otevřít úkol',
	'inbox.undone': 'Vráceno do Příchozích',
	'inbox.showAll': 'Zobrazit vše ({count})'
};
