import type { Message } from '../../core';
import type { messages as en } from '../en/teams';

// Messages for the "teams" area. Keys are prefixed "teams." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'teams.title': 'Týmy',
	'teams.new': 'Nový tým',
	'teams.loading': 'Načítání týmů…',
	'teams.role.manager': 'Manažer',
	'teams.role.member': 'Člen',
	'teams.role.change': 'Role uživatele {name}',
	'teams.role.failed': 'Roli se nepodařilo změnit',
	'teams.memberCount': {
		one: '{count} člen',
		few: '{count} členové',
		many: '{count} člena',
		other: '{count} členů'
	},
	'teams.view': 'Zobrazit',
	'teams.empty.text': 'Zatím žádné týmy.',
	'teams.empty.link': 'Vytvořit tým.',
	'teams.empty.adminHint': 'Tato stránka zobrazuje jen vaše vlastní týmy. Hledáte správu týmů?',
	'teams.empty.adminLink': 'Otevřít Správa → Týmy.',
	'teams.userFallback': 'Uživatel č. {id}',
	'teams.memberFallback': 'Člen č. {id}',
	'teams.members': 'Členové',
	'teams.noMembers': 'Zatím žádní členové.',
	'teams.projects.title': 'Projekty',
	'teams.projects.empty':
		'S tímto týmem zatím není sdílen žádný projekt. Otevřete projekt a přidejte tým přes Sdílet, nebo tým vyberte při vytváření projektu.',
	'teams.projects.newProject': 'Nový projekt',
	'teams.projects.archived': 'archivováno',

	'teams.create.title': 'Nový tým',
	'teams.create.submit': 'Vytvořit tým',
	'teams.create.submitting': 'Vytvářím…',
	'teams.create.failed': 'Tým se nepodařilo vytvořit',

	'teams.detail.loading': 'Načítání…',
	'teams.detail.edit': 'Upravit tým',
	'teams.detail.notFound': 'Tým nebyl nalezen.',

	'teams.edit.title': 'Upravit tým',
	'teams.edit.saveChanges': 'Uložit změny',
	'teams.edit.addMemberLabel': 'Přidat člena',
	'teams.edit.managerOnly': 'Tento tým může upravovat jen jeho manažer.',
	'teams.edit.managerHint': 'Manažeři přidávají a odebírají členy. Manažery jmenuje a odebírá jen správce.',
	'teams.edit.dangerZone': 'Nebezpečná zóna',
	'teams.edit.deleteTitle': 'Smazat tým',
	'teams.edit.deleteDesc':
		'Trvale odstraní tento tým i všechny jeho členy. Projekty sdílené s týmem už s jeho členy sdílené nebudou.',
	'teams.edit.confirmDelete': 'Smazat tento tým?',
	'teams.edit.requireMfa': 'Členové musí používat dvoufázové ověření',
	'teams.edit.requireMfaHint':
		'Nejdřív si ho zapněte na svém účtu. Členové bez něj ho budou muset nastavit, než budou moct pokračovat.',
	'teams.detail.mfaRequired': 'Členové tohoto týmu musí používat dvoufázové ověření.',
	'teams.leave.action': 'Opustit tým',
	'teams.leave.confirm':
		'Opustit tým „{name}“? Ztratíte přístup k projektům, které jsou s ním sdílené, pokud ho nemáte i jinak, a vaše nápady s ním přestanou být sdílené.',
	'teams.leave.done': 'Opustili jste tým',
	'teams.leave.lastManager':
		'Jste jeho poslední manažer, takže odejít nemůžete: správce musí nejdřív určit jiného.',
	'teams.edit.confirmRemove':
		'Odebrat z týmu: {name}? Ztratí přístup k projektům, které jsou s týmem sdílené, pokud ho nemá i jinak.'
};
