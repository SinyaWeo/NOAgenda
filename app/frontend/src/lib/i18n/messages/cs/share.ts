import type { Message } from '../../core';
import type { messages as en } from '../en/share';

// Messages for the "share" area (public read-only share links and the page they open). Keys are prefixed "share." (see ../README.md).
export const messages: Record<keyof typeof en, Message> = {
	'share.button': 'Veřejný odkaz',
	'share.title': 'Veřejný odkaz',
	'share.item.project': 'projekt',
	'share.item.task': 'úkol',
	'share.intro':
		'Kdokoli s odkazem uvidí tento {item} a vše v něm, jen pro čtení a bez přihlášení. Komentáře, přílohy, štítky a lidé se nezobrazují a pozdější změny se projeví hned. Dokumenty se zobrazí, jen pokud to níže zvolíte.',
	'share.notOwner': 'Veřejným odkazem může tento {item} sdílet jen jeho vlastník.',
	'share.disabled': 'Veřejné odkazy vypnul správce. Stávající odkazy nefungují, dokud je znovu nezapne.',
	'share.expiry': 'Platnost do (nepovinné)',
	'share.expiryHint': 'Odkaz přestane fungovat na konci tohoto dne.',
	'share.includeDocuments': 'Zahrnout dokumenty',
	'share.includeDocumentsHint':
		'Ukáže i dokumenty, které {item} a položky v něm mají, včetně těch přidaných později.',
	'share.confirm.documents':
		'Veřejné budou i jeho dokumenty, také každý, který do něj kdokoli přidá později.',
	'share.showsDocuments': 'Ukazuje dokumenty',
	'share.create': 'Vytvořit odkaz',
	'share.archived':
		'Tato položka je archivovaná, takže nový veřejný odkaz vytvořit nelze. Stávající odkazy níže lze stále zrušit.',
	'share.confirm.multiUser':
		'Kdokoli, kdo odkaz dostane, uvidí tento {item} a vše v něm, bez přihlášení. Vytvořte ho, jen pokud pravidla vaší organizace dovolují sdílet tento obsah mimo aplikaci. Vytvoření odkazu se zapíše do historie změn pod vaším jménem.',
	'share.confirm.singleUser':
		'Kdokoli, kdo odkaz dostane, uvidí tento {item} a vše v něm, bez přihlášení. Vytvořte ho, jen pokud tento obsah smí být veřejný (například neobsahuje osobní ani důvěrné údaje). Vytvoření odkazu se zapíše do historie změn.',
	'share.confirm.accept': 'Vytvořit veřejný odkaz',
	'share.created': 'Odkaz je vytvořený. Zkopírujte si ho hned, znovu se už nezobrazí:',
	'share.copy': 'Kopírovat odkaz',
	'share.copied': 'Odkaz zkopírován',
	'share.meta': '{prefix}… · Vytvořen {created}',
	'share.expires': 'Platí do {date}',
	'share.expired': 'Platnost skončila {date}',
	'share.noExpiry': 'Bez omezení platnosti',
	'share.used': 'Naposledy otevřen {date}',
	'share.neverUsed': 'Zatím neotevřen',
	'share.inactive': 'Nefunguje: jeho autor už položku nevlastní',
	'share.revoke': 'Zrušit odkaz',
	'share.revokeConfirm': 'Zrušit tento odkaz? Kdo ho používá, ztratí přístup okamžitě.',
	'share.revoked': 'Odkaz zrušen',
	'share.empty': 'Zatím žádné veřejné odkazy.',
	'share.page.badge': 'Sdíleno jen pro čtení',
	'share.page.notFound': 'Tento odkaz nefunguje. Možná vypršel nebo byl zrušen.',
	'share.page.expires': 'Odkaz platí do {date}.',
	'share.page.truncated': 'Zobrazena je jen část: je příliš rozsáhlý.',
	'share.page.progress': 'Hotové úkoly: {done} z {total}',
	'share.page.start': 'Začátek',
	'share.page.due': 'Termín',
	'share.page.archived': 'Archivováno',
	'share.page.empty': 'Zatím v něm nic není.',
	'share.page.description': 'Popis',
	'share.page.documents': 'Dokumenty',
	'share.page.documentFailed': 'Dokument se nepodařilo načíst.',
	'share.page.priority': 'Priorita: {priority}',
	'share.page.footer': 'Sdíleno z aplikace {app}',
	'share.page.unavailable': 'Stránku se teď nepodařilo načíst. Odkaz může být v pořádku.',
	'share.demo': 'V ukázkové verzi jsou veřejné odkazy vypnuté.'
};
