import type { MessageKey, Params } from '#lib/i18n/index.js';
import type { ActivityEntry } from '#lib/types.js';
import { labelTitleOf } from '#lib/labels.js';

/** The translator `t` is passed in, so these helpers stay pure and testable. */
export type Translate = (key: MessageKey, params?: Params) => string;

const k = (key: string) => key as MessageKey;

type Change = { from: unknown; to: unknown };

function isChange(v: unknown): v is Change {
	return typeof v === 'object' && v !== null && 'from' in v && 'to' in v;
}

function change(e: ActivityEntry, field: string): Change | null {
	const c = e.changes?.[field];
	return isChange(c) ? c : null;
}

function text(v: unknown): string {
	return typeof v === 'string' ? v : v == null ? '' : String(v);
}

/** Someone an entry is about. A deleted account keeps its id but no name; what it was assigned or owned says so itself. */
export function personName(who: { id?: number | null; username: string | null }, t: Translate): string {
	return who.username ?? t(who.id != null ? 'common.deletedUser' : 'common.unknown');
}

function person(v: unknown, t: Translate): string {
	if (typeof v === 'object' && v !== null && 'deletedUser' in v) return t('common.deletedUser');
	return text(v) || t('common.unknown');
}

/**
 * One sentence: who did what to which task or project. Names come from the entry itself, so they survive the deletion
 * of the item; of a deleted account none is left.
 */
export function describeActivity(e: ActivityEntry, t: Translate): string {
	const user = personName(e.actor, t);
	// An agent is named first, but always with its user: a token can be given any name, even someone else's.
	const actor = e.actor.apiToken ? t('activity.viaToken', { token: e.actor.apiToken, user }) : user;
	const title = e.nodeTitle ?? t('activity.untitled');
	const base: Params = { actor, title };
	const say = (key: string, extra: Params = {}) => t(k(`activity.action.${key}`), { ...base, ...extra });
	const type = e.nodeType;
	const keys = Object.keys(e.changes ?? {});

	switch (e.action) {
		case `${type}.created`:
			return say(`${type}.created`);
		case `${type}.updated`: {
			if (keys.length === 1 && keys[0] === 'isArchived') {
				return say(`${type}.${change(e, 'isArchived')?.to ? 'archived' : 'restored'}`);
			}
			if (keys.length === 1 && keys[0] === 'parentId') return say(`${type}.moved`);
			return say(`${type}.updated`);
		}
		case `${type}.restored`:
			return say(`${type}.undeleted`);
		case `${type}.deleted`: {
			const n = Number(change(e, 'descendants')?.from ?? 0);
			return n > 0 ? say(`${type}.deletedWith`, { count: n }) : say(`${type}.deleted`);
		}
		case 'comment.created':
		case 'comment.updated':
			return say(e.action);
		case 'comment.deleted': {
			// Named only when somebody else removed it.
			const author = change(e, 'author')?.from;
			return author ? say('comment.deletedOf', { author: person(author, t) }) : say(e.action);
		}
		case 'task.assignee_changed': {
			const c = change(e, 'assignee');
			const from = person(c?.from, t);
			const to = person(c?.to, t);
			if (!c?.from) return say('assignee.set', { to });
			if (!c.to) return say('assignee.cleared', { from });
			return say('assignee.changed', { from, to });
		}
		case 'project.owner_changed': {
			const c = change(e, 'owner');
			return say('owner.changed', {
				from: person(c?.from, t),
				to: person(c?.to, t)
			});
		}
		case 'project.share_changed': {
			const c = change(e, 'share');
			const target = e.changes?.target as { type?: string; name?: string | null; id?: number } | undefined;
			const kind = target?.type === 'team' ? 'team' : 'user';
			const who = target?.name ?? (kind === 'user' ? t('common.deletedUser') : `#${target?.id ?? ''}`);
			const perm = (v: unknown) => t(k(`common.permission.${text(v)}`));
			if (!c?.from) return say(`share.${kind}.added`, { target: who, permission: perm(c?.to) });
			if (!c.to) return say(`share.${kind}.removed`, { target: who });
			return say(`share.${kind}.changed`, { target: who, from: perm(c.from), to: perm(c.to) });
		}
		case `${type}.share_link_created`:
			return say(`${type}.shareLinkCreated`);
		case `${type}.share_link_revoked`:
			return say(`${type}.shareLinkRevoked`);
		case 'task.label_changed': {
			const c = change(e, 'label') as (Change & { fromKey?: unknown; toKey?: unknown }) | null;
			return c?.to
				? say('label.added', { label: labelTitleOf(c.to, c.toKey, t) })
				: say('label.removed', { label: labelTitleOf(c?.from, c?.fromKey, t) });
		}
		case 'task.checklist_changed': {
			const item = change(e, 'item');
			const done = change(e, 'done');
			const from = typeof item?.from === 'string' ? item.from : '';
			const to = typeof item?.to === 'string' ? item.to : '';
			if (done) return say(done.to ? 'checklist.checked' : 'checklist.unchecked', { item: to });
			if (!from) return say('checklist.added', { item: to });
			if (!to) return say('checklist.removed', { item: from });
			return say('checklist.renamed', { from, item: to });
		}
		case 'task.relation_changed':
		case 'project.relation_changed': {
			const c = change(e, 'relation');
			const added = !!c?.to;
			const rel = (added ? c?.to : c?.from) as
				| { kind?: string; taskId?: number; projectId?: number; title?: string | null; hidden?: boolean }
				| undefined;
			return say(added ? 'relation.added' : 'relation.removed', {
				kind: rel?.kind ? t(k(`tasks.relationKind.${rel.kind}`)) : '',
				other: rel?.hidden
					? t('activity.hiddenItem')
					: (rel?.title ?? `#${rel?.taskId ?? rel?.projectId ?? ''}`)
			});
		}
		case 'task.attachment_changed': {
			const c = change(e, 'attachment');
			return c?.to
				? say('attachment.added', { file: text(c.to) })
				: say('attachment.removed', { file: text(c?.from) });
		}
		case `${type}.document_changed`: {
			const c = change(e, 'document');
			const op = text(e.changes?.op);
			const from = text(c?.from);
			const renamed = op === 'edited' && from !== text(c?.to);
			return say(`document.${renamed ? 'renamed' : op}`, { from, document: text(c?.to) || from });
		}
		default:
			return say('unknown');
	}
}

const DATE_FIELDS = new Set(['dueDate', 'startDate', 'repeatUntil']);
const TEXT_FIELDS = new Set(['description']);
const KNOWN_FIELDS = new Set([
	'title',
	'name',
	'description',
	'status',
	'priority',
	'dueDate',
	'startDate',
	'percentDone',
	'parentId',
	'isArchived',
	'isChecklist',
	'dueHasTime',
	'startHasTime',
	'bucketId'
]);
const YES_NO_FIELDS = new Set(['isArchived', 'isChecklist', 'dueHasTime', 'startHasTime']);
/** Whether a date has a time: told by the date itself when that changed too. */
const DATE_OF_FLAG: Record<string, string> = { dueHasTime: 'dueDate', startHasTime: 'startDate' };

function fieldKey(field: string): string {
	return field.startsWith('repeat') ? 'repeat' : field;
}

function valueText(
	e: ActivityEntry,
	field: string,
	v: unknown,
	t: Translate,
	dateText: (v: string) => string
): string {
	if (YES_NO_FIELDS.has(field)) return t(v ? 'activity.yes' : 'activity.no');
	if (v == null || v === '') return t('activity.noValue');
	if (field === 'status') return t(k(`common.status.${text(v)}`));
	if (field === 'priority') return t(k(`common.priority.${text(v)}`));
	if (DATE_FIELDS.has(field)) return dateText(text(v));
	if (field === 'percentDone') return `${text(v)} %`;
	if (field === 'parentId') return e.parents?.[Number(v)] ?? t('activity.hiddenItem');
	return text(v);
}

/**
 * The field-by-field details of an edit ("Priority: Low → High"). Empty for entries that say it all in the sentence.
 * `dateText` is `formatDateText`: whole days come as "2026-11-16".
 */
export function changeLines(e: ActivityEntry, t: Translate, dateText: (v: string) => string): string[] {
	if (e.action === 'project.owner_changed') {
		const reason = text(e.changes?.reason);
		return reason ? [t('activity.reason', { reason })] : [];
	}
	if (e.action === 'project.share_changed') {
		return e.changes?.outsideTeam ? [t('activity.share.outsideTeam')] : [];
	}
	if (e.action.endsWith('.share_link_created') || e.action.endsWith('.share_link_revoked')) {
		const link = e.changes?.link as
			{ prefix?: unknown; expiresAt?: unknown; documents?: unknown } | undefined;
		const lines = link?.prefix ? [t('activity.shareLink.prefix', { prefix: text(link.prefix) })] : [];
		if (link?.expiresAt)
			lines.push(t('activity.shareLink.expires', { date: dateText(text(link.expiresAt)) }));
		if (link?.documents) lines.push(t('activity.shareLink.documents'));
		return lines;
	}
	if (!e.action.endsWith('.updated') || !e.changes) return [];
	const keys = Object.keys(e.changes);
	if (keys.length === 1 && keys[0] === 'isArchived') return [];
	const lines: string[] = [];
	const seen = new Set<string>();
	for (const [field, value] of Object.entries(e.changes)) {
		if (!isChange(value) || (field in DATE_OF_FLAG && DATE_OF_FLAG[field] in e.changes)) continue;
		const label = fieldKey(field);
		if (seen.has(label)) continue; // several repeat* fields read as one line
		const name = KNOWN_FIELDS.has(label) || label === 'repeat' ? t(k(`activity.field.${label}`)) : label;
		if (TEXT_FIELDS.has(field) || label === 'repeat') {
			seen.add(label);
			lines.push(t('activity.valueChanged', { field: name }));
			continue;
		}
		const from = valueText(e, field, value.from, t, dateText);
		const to = valueText(e, field, value.to, t, dateText);
		// Two places the reader may not open would read the same; so may values that differ only in how they are stored.
		if (from !== to) lines.push(t('activity.change', { field: name, from, to }));
	}
	return lines;
}
