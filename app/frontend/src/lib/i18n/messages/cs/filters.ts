import type { Message } from '../../core';
import type { messages as en } from '../en/filters';

// Messages for the "filters" area (saved filters page, criteria editor, filter chips). Keys are prefixed "filters." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'filters.title': 'Uložené filtry',
	'filters.name': 'Název filtru',
	'filters.descriptionOptional': 'Popis (nepovinný)',
	'filters.save': '+ Uložit filtr',
	'filters.empty': 'Zatím žádné uložené filtry. Vytvořte první výše.',
	'filters.confirmDelete': 'Smazat filtr „{name}“?',

	'filters.editor.anyStatus': 'Jakýkoli stav',
	'filters.editor.anyPriority': 'Jakákoli priorita',
	'filters.editor.anyProject': 'Jakýkoli projekt',
	'filters.editor.searchText': 'Hledaný text',
	'filters.editor.searchPlaceholder': 'Slova v názvu nebo popisu…',
	'filters.editor.anyTime': 'Kdykoli',
	'filters.editor.hideDone': 'Skrýt hotové',
	'filters.editor.due.overdue': 'Po termínu',
	'filters.editor.due.today': 'Dnes',
	'filters.editor.due.week': 'Příštích 7 dní',
	'filters.editor.due.month': 'Příštích 30 dní',
	'filters.editor.due.none': 'Bez termínu',

	'filters.chip.status': 'Stav: {value}',
	'filters.chip.priority': 'Priorita: {value}',
	'filters.chip.project': 'Projekt: {name}',
	'filters.chip.projectId': 'Projekt č. {id}',
	'filters.chip.projectGone': 'Projekt: už není dostupný',
	'filters.chip.search': 'Hledání: {value}',
	'filters.chip.due': 'Termín: {value}',
	'filters.chip.hideDone': 'Skrýt hotové',
	'filters.due.overdue': 'po termínu',
	'filters.due.today': 'dnes',
	'filters.due.week': 'příštích 7 dní',
	'filters.due.month': 'příštích 30 dní',
	'filters.due.none': 'bez termínu',
	'filters.unknownProject': 'Projekt, který už nemůžete otevřít'
};
