import type { Message } from '../../core';
import type { messages as en } from '../en/dashboard';

// Messages for the "dashboard" area (dashboard page and the Upcoming page). Keys are prefixed "dashboard." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'dashboard.loadFailed': 'Přehled se nepodařilo načíst.',
	'dashboard.stat.projects': 'Projekty',
	'dashboard.stat.upcoming': 'Nadcházející',
	'dashboard.stat.overdue': 'Po\u00a0termínu',
	'dashboard.quickAdd.title': 'Rychlé přidání',
	'dashboard.quickAdd.hint':
		'Přidat jako úkoly vytvoří jeden úkol z každého řádku (Ctrl+Enter), Přidat jako nápad uloží celý text jako jeden nápad. Bez projektu jde vše do Příchozích.',
	'dashboard.quickAdd.syntaxTitle': 'Zkratky',
	'dashboard.quickAdd.syntax':
		'Termín: dnes, zítra, v pátek, příští týden, za 3 dny, 24.12., 2026-12-24, čas 14:00\nPriorita: !1 (nízká) … !5 (ihned)\nOpakování: denně, každý týden, každé 2 měsíce, každé pondělí\nŠtítek: #štítek, projekt: +Projekt (s mezerami v uvozovkách: #"hluboká práce")\nFunguje i angličtina (tomorrow, next week, every day). Slovo začínající \\ zůstane textem.\nNapište !, # nebo + a vyberte ze seznamu.',
	'dashboard.quickAdd.suggest.priorities': 'Priority',
	'dashboard.quickAdd.suggest.projects': 'Projekty',
	'dashboard.quickAdd.suggest.labels': 'Štítky',
	'dashboard.quickAdd.placeholder': 'Úkoly, nápady, poznámky… (jeden úkol na řádek)',
	'dashboard.quickAdd.noProject': 'Příchozí (bez projektu)',
	'dashboard.quickAdd.previewTitle': 'Jako úkoly:',
	'dashboard.quickAdd.adding': 'Přidávám…',
	'dashboard.quickAdd.addTasks': {
		one: 'Přidat jako úkol',
		few: 'Přidat jako {count} úkoly',
		many: 'Přidat jako {count} úkolu',
		other: 'Přidat jako {count} úkolů'
	},
	'dashboard.quickAdd.shortcut': 'Ctrl+Enter (⌘+Enter na Macu)',
	'dashboard.quickAdd.addedToInbox': 'Přidáno do Příchozích',
	'dashboard.quickAdd.added': 'Přidáno',
	'dashboard.quickAdd.addIdea': 'Přidat jako nápad',
	'dashboard.quickAdd.ideaAdded': 'Nápad přidán',
	'dashboard.quickAdd.ideaFailed': 'Nápad se nepodařilo přidat',
	'dashboard.quickAdd.lineTooLong': 'Název úkolu může mít nejvýše {max} znaků.',
	'dashboard.quickAdd.failed': 'Úkol se nepodařilo přidat',
	'dashboard.overdue.title': 'Po termínu',
	'dashboard.upcomingTasks.title': 'Nadcházející úkoly',
	'dashboard.viewAll': 'Zobrazit vše',
	'dashboard.recentProjects.title': 'Nedávné projekty',
	'dashboard.recentProjects.empty': 'Zatím žádné projekty. {link}.',
	'dashboard.recentProjects.create': 'Vytvořit projekt',

	'dashboard.upcoming.title': 'Nadcházející úkoly'
};
