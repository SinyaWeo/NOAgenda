import type { Message } from '../../core';
import type { messages as en } from '../en/documents';

// Messages for the "documents" area (Markdown documents of tasks, projects and ideas). Keys are prefixed "documents." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'documents.title': 'Dokumenty',
	'documents.titleWithCount': 'Dokumenty ({count})',
	'documents.hint':
		'Delší texty, které sem patří, třeba poznámky nebo zadání. Přečte si je každý, kdo může číst tuto položku.',
	'documents.empty': 'Zatím žádné dokumenty.',
	'documents.newTitle': 'Název nového dokumentu',
	'documents.add': 'Přidat dokument',
	'documents.adding': 'Přidávání…',
	'documents.created': 'Dokument vytvořen',
	'documents.full': 'Jedna položka může mít nejvýše tolik dokumentů: {count}.',
	'documents.changed': 'Změněno {when}, změnil(a) {who}',
	'documents.more': 'Další akce: {title}',
	'documents.moveUp': 'Posunout nahoru',
	'documents.moveDown': 'Posunout dolů',
	'documents.moved': '{title}: {place}. místo z {count}',
	'documents.download': 'Stáhnout (.md)',
	'documents.confirmDelete': 'Přesunout dokument „{title}“ do koše?',
	'documents.deleted': 'Dokument přesunut do koše',
	'documents.restored': 'Dokument obnoven',
	'documents.showDeleted': 'Smazané dokumenty',
	'documents.noneDeleted': 'Žádné smazané dokumenty.',

	'documents.import.button': 'Importovat soubory .md',
	'documents.import.done': {
		one: 'Importován {count} dokument',
		few: 'Importovány {count} dokumenty',
		many: 'Importováno {count} dokumentu',
		other: 'Importováno {count} dokumentů'
	},
	'documents.import.notText': '{name}: toto není textový soubor v UTF-8.',
	'documents.import.tooLong': '{name}: text je delší než povolený počet znaků ({max}).',

	'documents.edit': 'Upravit',
	'documents.noContent': 'Zatím tu nic není napsáno.',
	'documents.readOnly': 'Tento dokument můžete číst, ale ne měnit.',
	'documents.field.text': 'Text (Markdown)',
	'documents.mode.label': 'Psaní nebo náhled',
	'documents.mode.write': 'Psaní',
	'documents.mode.preview': 'Náhled',
	'documents.length': 'Počet znaků: {count} z {max}',
	'documents.tooLong': 'Text je příliš dlouhý. Počet znaků: {count} z {max}.',
	'documents.titleMissing': 'Dokument musí mít název.',
	'documents.saved': 'Dokument uložen',
	'documents.leave': 'To, co jste tu napsali, ještě není uložené. Opustit stránku?',
	'documents.history': 'Historie verzí',

	'documents.format.label': 'Formátování',
	'documents.format.heading': 'Nadpis',
	'documents.format.bold': 'Tučně',
	'documents.format.italic': 'Kurzíva',
	'documents.format.list': 'Seznam',
	'documents.format.checklist': 'Zaškrtávací seznam',
	'documents.format.link': 'Odkaz',
	'documents.format.code': 'Kód',

	'documents.markdown.table': 'Tabulka',
	'documents.markdown.checked': 'Hotovo:',
	'documents.markdown.unchecked': 'Nehotovo:'
};
