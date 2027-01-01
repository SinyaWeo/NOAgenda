import type { Message } from '../../core';
import type { messages as en } from '../en/templates';

// Messages for the "templates" area. Keys are prefixed "templates." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'templates.title': 'Šablony',
	'templates.hint':
		'Založte projekt nebo úkol ze šablony. Jako šablonu můžete uložit kterýkoli projekt nebo úkol z jeho stránky.',
	'templates.loadFailed': 'Šablony se nepodařilo načíst.',
	'templates.builtin': 'Úvodní šablony',
	'templates.mine': 'Moje šablony',
	'templates.mineEmpty':
		'Zatím nemáte žádné šablony. Otevřete nastavení projektu nebo úkol a zvolte „Uložit jako šablonu“.',
	'templates.kind.project': 'Projekt',
	'templates.kind.task': 'Úkol',
	'templates.taskCount': {
		one: '{count} úkol',
		few: '{count} úkoly',
		many: '{count} úkolu',
		other: '{count} úkolů'
	},
	'templates.useAction': 'Použít',
	'templates.preview': 'Náhled',
	'templates.hidePreview': 'Skrýt náhled',
	'templates.previewFailed': 'Šablonu se nepodařilo načíst.',
	'templates.rename': 'Přejmenovat',
	'templates.renamed': 'Šablona přejmenována.',
	'templates.renameFailed': 'Šablonu se nepodařilo přejmenovat.',
	'templates.delete': 'Smazat',
	'templates.confirmDelete': 'Smazat šablonu „{name}“? Projekty a úkoly z ní vytvořené zůstanou.',
	'templates.deleted': 'Šablona smazána.',
	'templates.deleteFailed': 'Šablonu se nepodařilo smazat.',
	'templates.checklistItems': 'Položky checklistu',
	'templates.repeats': 'opakuje se',
	'templates.dueDay': '{day}. den',
	'templates.use.title': 'Použít šablonu „{name}“',
	'templates.use.name': 'Název',
	'templates.use.projectParent': 'Umístit pod',
	'templates.use.taskParent': 'Přidat do',
	'templates.use.topLevel': '(nejvyšší úroveň)',
	'templates.use.personal': '(moje osobní úkoly)',
	'templates.use.startDate': 'Začít dne',
	'templates.use.startHint': 'Data v šabloně se počítají od tohoto dne.',
	'templates.use.submit': 'Vytvořit',
	'templates.use.submitting': 'Vytvářím…',
	'templates.use.created': 'Vytvořeno ze šablony.',
	'templates.use.failed': 'Ze šablony se nepodařilo vytvořit.',
	'templates.save.action': 'Uložit jako šablonu',
	'templates.save.title': 'Uložit jako šablonu',
	'templates.save.name': 'Název šablony',
	'templates.save.description': 'Popis',
	'templates.save.included':
		'Uloží se: vše pod ním kromě archivovaných položek, s názvy, popisy, prioritami, štítky, sloupci Kanbanu, závislostmi, pravidly opakování, připomínkami před termínem a daty vztaženými k prvnímu z nich.',
	'templates.save.notIncluded':
		'Neuloží se: stav, průběh, řešitelé, komentáře, přílohy, dokumenty a sdílení.',
	'templates.save.submit': 'Uložit',
	'templates.save.submitting': 'Ukládám…',
	'templates.save.saved': 'Uloženo jako šablona.',
	'templates.save.failed': 'Šablonu se nepodařilo uložit.',
	'templates.save.projectDesc': 'Použijte strukturu tohoto projektu i s úkoly a podúkoly pro nové projekty.',
	'templates.fromTemplate': 'Začít ze šablony',
	'templates.fromTemplateHint': 'Nebo začněte s hotovou strukturou:',
	'templates.all': 'Všechny šablony'
};
