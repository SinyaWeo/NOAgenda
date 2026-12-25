import type { Message } from '../../core';
import type { messages as en } from '../en/dashboard';

// Messages for the "dashboard" area (dashboard page and the Upcoming page). Keys are prefixed "dashboard." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'dashboard.loadFailed': 'Přehled se nepodařilo načíst.',
	'dashboard.stat.inbox': 'Příchozí',
	'dashboard.stat.projects': 'Projekty',
	'dashboard.stat.upcoming': 'Nadcházející',
	'dashboard.stat.upcomingHint': 'Otevřené úkoly s termínem v příštích 7 dnech',
	'dashboard.stat.overdue': 'Po\u00a0termínu',
	'dashboard.first.title': 'Vítejte! Čím chcete začít?',
	'dashboard.first.intro': 'Napište něco níže do Rychlého přidání, nebo:',
	'dashboard.first.task': 'Vytvořte úkol',
	'dashboard.first.taskText': 'S termínem, připomínkami a kontrolním seznamem.',
	'dashboard.first.project': 'Založte projekt',
	'dashboard.first.projectText': 'Úkoly pohromadě jako seznam, nástěnka nebo časová osa.',
	'dashboard.first.template': 'Použijte šablonu',
	'dashboard.first.templateText': 'Hotový projekt, ve kterém se rozkoukáte.',
	'dashboard.first.import': 'Přeneste si úkoly',
	'dashboard.first.importText': 'Z Trella, Todoistu, Vikunje nebo z tabulky.',
	'dashboard.quickAdd.title': 'Rychlé přidání',
	'dashboard.quickAdd.hint':
		'Napište, co máte v hlavě. Bez +Projektu to půjde do Příchozích a roztřídíte to později.',
	'dashboard.quickAdd.syntaxTitle': 'Zkratky',
	'dashboard.quickAdd.syntax':
		'Více řádků: jeden úkol (první řádek je název), úkol z každého řádku, nebo jeden nápad: vyberte tlačítkem. Ctrl+Enter je první z nich.\nTermín: dnes, zítra, v pátek, příští týden, za 3 dny, do pátku, 5. března, 24.12., 2026-12-24, čas 14:00 nebo v 9 hodin\nPriorita: !1 (nízká) … !5 (ihned)\nOpakování: denně, každý týden, každé 2 měsíce, každé pondělí\nŠtítek: #štítek, projekt: +Projekt (s mezerami v uvozovkách: #"hluboká práce")\nFunguje i angličtina (tomorrow, next week, every day). Slovo začínající \\ zůstane textem.\nNapište !, # nebo + a vyberte ze seznamu.',
	'dashboard.quickAdd.suggest.priorities': 'Priority',
	'dashboard.quickAdd.suggest.projects': 'Projekty',
	'dashboard.quickAdd.suggest.labels': 'Štítky',
	'dashboard.quickAdd.placeholder': 'Úkoly, nápady, poznámky…',
	'dashboard.quickAdd.previewTitle': 'Jako úkoly:',
	'dashboard.quickAdd.adding': 'Přidávám…',
	'dashboard.quickAdd.addTask': 'Přidat jako úkol',
	'dashboard.quickAdd.addSingleTask': 'Přidat jako jeden úkol',
	'dashboard.quickAdd.addTasks': 'Přidat jako úkoly',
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

	'dashboard.upcoming.title': 'Nadcházející úkoly'
};
