import type { Message } from '../../core';
import type { messages as en } from '../en/ideas';

// Messages for the "ideas" area. Keys are prefixed "ideas." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'ideas.title': 'Nápady',
	'ideas.subtitle':
		'Soukromé poznámky a nápady. Vidíte je jen vy, dokud některý nenasdílíte týmu. Hotový nápad si zaškrtněte.',
	'ideas.newPlaceholder': 'Zapište si nápad…',
	'ideas.project': 'Projekt',
	'ideas.noProject': 'Bez projektu',
	'ideas.add': '+ Přidat nápad',
	'ideas.adding': 'Přidávám…',
	'ideas.empty': 'Zatím žádné nápady. Zapište první výše.',
	'ideas.confirmDelete': 'Přesunout tento nápad do koše?',
	'ideas.sharedBy': 'Sdílí {name}',
	'ideas.shareWith': 'Sdílet s týmy',
	'ideas.noTeams': 'Nejste členem žádného týmu.',
	'ideas.done': 'Hotovo',
	'ideas.showCompleted': 'Zobrazit dokončené ({count})',
	'ideas.hideCompleted': 'Skrýt dokončené ({count})',
	'ideas.convertTo.task': 'Převést na úkol',
	'ideas.convertTo.project': 'Převést na projekt',
	'ideas.converted.task': 'Nápad byl převeden na úkol',
	'ideas.converted.project': 'Nápad byl převeden na projekt',
	'ideas.convertHint.task': 'Stane se úkolem, v projektu nápadu, pokud nějaký má',
	'ideas.convertHint.project': 'Stane se vaším novým samostatným projektem, ne součástí projektu nápadu',
	'ideas.moveHint': 'Zařadí nápad do projektu, který vyberete',
	'ideas.moved': 'Nápad přesunut do projektu {project}',
	'ideas.unfiled': 'Nápad vyřazen z projektu',
	'ideas.removeFromProject': 'Odebrat z projektu',
	'ideas.removeFromProjectHint': 'Zůstane na stránce Nápady bez projektu',
	'ideas.openInIdeas': 'Otevřít v Nápadech',
	'ideas.clickToEdit': 'Kliknutím upravíte',
	'ideas.convertFailed': 'Nápad se nepodařilo převést',
	'ideas.saveFailed': 'Nápad se nepodařilo uložit',
	'ideas.inProject.title': 'Nápady',
	'ideas.inProject.show': 'Zobrazit nápady',
	'ideas.inProject.hint': 'Zobrazují se jen vaše nápady a nápady, které s vámi sdílí tým.',
	'ideas.inProject.empty': 'V tomto projektu nevidíte žádné nápady.',
	'ideas.inProject.all': 'Všechny nápady',
	'ideas.inProject.add': 'Přidat jako nápad',
	'ideas.inProject.addFailed': 'Nápad se nepodařilo přidat',
	'ideas.inProject.convertInto': 'Převést na úkol do sloupce',
	'ideas.inProject.mapHeader': 'Nápady ({count})',
	'ideas.sharedWithCount': {
		one: 'Sdíleno s {count} týmem',
		few: 'Sdíleno s {count} týmy',
		many: 'Sdíleno s {count} týmy',
		other: 'Sdíleno s {count} týmy'
	}
};
