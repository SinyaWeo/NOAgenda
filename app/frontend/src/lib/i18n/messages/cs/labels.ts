import type { Message } from '../../core';
import type { messages as en } from '../en/labels';

// Messages for the "labels" area. Keys are prefixed "labels." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'labels.title': 'Štítky',
	'labels.newPlaceholder': 'Název nového štítku',
	'labels.pickColor': 'Vybrat barvu',
	'labels.add': '+ Přidat štítek',
	'labels.adding': 'Přidávám…',
	'labels.empty': 'Zatím nemáte žádné vlastní štítky. Vytvořte si je výše.',
	'labels.confirmDelete': 'Smazat štítek „{name}“? Zmizí ze všech úkolů, které ho mají.',
	'labels.builtinHeading': 'Vestavěné štítky',
	'labels.builtinHint': 'Má je k dispozici každý a zobrazují se v jazyce každého uživatele. Nelze je měnit.',
	'labels.mineHeading': 'Moje štítky',
	'labels.builtin.urgent': 'Naléhavé',
	'labels.builtin.important': 'Důležité',
	'labels.builtin.bug': 'Chyba',
	'labels.builtin.feature': 'Funkce',
	'labels.builtin.idea': 'Nápad',
	'labels.builtin.question': 'Dotaz',
	'labels.builtin.waiting': 'Čeká se',
	'labels.builtin.blocked': 'Blokováno',
	'labels.nameLabel': 'Název štítku'
};
