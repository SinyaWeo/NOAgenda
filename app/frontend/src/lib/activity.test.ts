import { describe, expect, it } from 'vitest';
import { translate } from '#lib/i18n/translate.js';
import type { MessageKey, Params } from '#lib/i18n/index.js';
import type { ActivityEntry } from '#lib/types.js';
import { changeLines, describeActivity } from './activity';

const en = (key: MessageKey, params?: Params) => translate('en', key, params);
const cs = (key: MessageKey, params?: Params) => translate('cs', key, params);
const date = (v: string) => v.slice(0, 10);

const entry = (over: Partial<ActivityEntry>): ActivityEntry => ({
	id: 1,
	createdAt: '2026-11-22T10:00:00Z',
	action: 'task.updated',
	nodeId: 5,
	nodeType: 'task',
	nodeTitle: 'Write docs',
	projectId: 10,
	actor: { id: 2, username: 'alice' },
	changes: null,
	...over
});

describe('describeActivity', () => {
	it('says what was done to which document', () => {
		const said = (op: string, from: string | null, to: string | null) =>
			describeActivity(
				entry({ action: 'task.document_changed', changes: { document: { from, to }, op } }),
				en
			);
		expect(said('created', null, 'Plan')).toBe('alice added document “Plan” to “Write docs”');
		expect(said('edited', 'Plan', 'Plan')).toBe('alice edited document “Plan” of “Write docs”');
		expect(said('edited', 'Plan', 'Map')).toBe('alice renamed document “Plan” of “Write docs” to “Map”');
		expect(said('moved', 'Plan', 'Plan')).toContain('changed the place of document “Plan”');
		expect(said('deleted', 'Plan', null)).toBe('alice deleted document “Plan” of “Write docs”');
		expect(said('restored', null, 'Plan')).toContain('restored document “Plan”');
		expect(said('purged', 'Plan', null)).toContain('“Plan” of “Write docs” permanently');
	});

	it('describes checklist changes: added, renamed, removed, ticked and unticked', () => {
		const ck = (changes: Record<string, unknown>) =>
			describeActivity(entry({ action: 'task.checklist_changed', changes }), en);
		expect(ck({ item: { from: null, to: 'Water' } })).toBe(
			'alice added checklist item “Water” to “Write docs”'
		);
		expect(ck({ item: { from: 'Water', to: 'Tea' } })).toBe(
			'alice renamed checklist item “Water” to “Tea” in “Write docs”'
		);
		expect(ck({ item: { from: 'Tea', to: null } })).toBe(
			'alice removed checklist item “Tea” from “Write docs”'
		);
		expect(ck({ item: { from: 'Tea', to: 'Tea' }, done: { from: false, to: true } })).toBe(
			'alice ticked “Tea” in “Write docs”'
		);
		expect(ck({ item: { from: 'Tea', to: 'Tea' }, done: { from: true, to: false } })).toBe(
			'alice unticked “Tea” in “Write docs”'
		);
	});

	it('names the actor and the item', () => {
		expect(describeActivity(entry({ action: 'task.created' }), en)).toBe('alice created task “Write docs”');
	});

	it("says whose comment was removed, when it was somebody else's", () => {
		const removed = (changes: Record<string, unknown> | null) =>
			describeActivity(entry({ action: 'comment.deleted', changes }), en);
		expect(removed(null)).toBe('alice deleted a comment on “Write docs”');
		expect(removed({ author: { from: 'bob', to: null } })).toBe(
			'alice deleted a comment by bob on “Write docs”'
		);
		expect(removed({ author: { from: { deletedUser: true }, to: null } })).toBe(
			'alice deleted a comment by Deleted user on “Write docs”'
		);
	});

	it('names the API token of an agent, together with its user', () => {
		const e = entry({ action: 'task.created', actor: { id: 2, username: 'alice', apiToken: 'OpenClaw' } });
		expect(describeActivity(e, en)).toBe('OpenClaw (API token of alice) created task “Write docs”');
		expect(describeActivity(e, cs)).toContain('OpenClaw (API token uživatele alice)');
	});

	it('survives a deleted user and an untitled item', () => {
		const e = entry({
			action: 'project.created',
			nodeType: 'project',
			nodeTitle: null,
			actor: { id: null, username: null }
		});
		expect(describeActivity(e, en)).toBe('Unknown created project “untitled”');
	});

	it('a deleted account is named as such, wherever it appears', () => {
		const gone = { deletedUser: true };
		const by = entry({ action: 'task.created', actor: { id: 7, username: null } });
		expect(describeActivity(by, en)).toBe('Deleted user created task “Write docs”');
		const assigned = entry({
			action: 'task.assignee_changed',
			changes: { assignee: { from: gone, to: 'bob' } }
		});
		expect(describeActivity(assigned, en)).toBe('alice reassigned “Write docs” from Deleted user to bob');
		const owner = entry({
			action: 'project.owner_changed',
			nodeType: 'project',
			changes: { owner: { from: 'bob', to: gone } }
		});
		expect(describeActivity(owner, en)).toContain('to Deleted user');
		const share = entry({
			action: 'project.share_changed',
			nodeType: 'project',
			changes: { target: { type: 'user', id: 7, name: null }, share: { from: null, to: 'read' } }
		});
		expect(describeActivity(share, cs)).toContain('Smazaný uživatel');
	});

	it('reads a project owner change with both usernames, in both languages', () => {
		const e = entry({
			action: 'project.owner_changed',
			nodeType: 'project',
			nodeTitle: 'Home',
			changes: { owner: { from: 'bob', to: 'carol' } }
		});
		expect(describeActivity(e, en)).toBe('alice transferred project “Home” from bob to carol');
		expect(describeActivity(e, cs)).toBe('alice: vlastník projektu „Home“ změněn: bob → carol');
		expect(changeLines(e, en, date)).toEqual([]);
		const withReason = { ...e, changes: { ...e.changes, reason: 'Bob left' } };
		expect(changeLines(withReason, en, date)).toEqual(['Reason: Bob left']);
		expect(changeLines(withReason, cs, date)).toEqual(['Důvod: Bob left']);
	});

	it('reads archive, restore and move as such', () => {
		const archived = entry({ changes: { isArchived: { from: false, to: true } } });
		const restored = entry({ changes: { isArchived: { from: true, to: false } } });
		const moved = entry({ changes: { parentId: { from: 1, to: 2 } } });
		expect(describeActivity(archived, en)).toBe('alice archived task “Write docs”');
		expect(describeActivity(restored, en)).toBe('alice restored task “Write docs”');
		expect(describeActivity(moved, en)).toBe('alice moved task “Write docs”');
	});

	it('says what went with a deleted item, with plurals in both languages', () => {
		const e = (n: number) =>
			entry({ action: 'project.deleted', nodeType: 'project', changes: { descendants: { from: n, to: 0 } } });
		expect(describeActivity(e(0), en)).toBe('alice deleted project “Write docs”');
		expect(describeActivity(e(1), en)).toBe('alice deleted project “Write docs” and 1 item in it');
		expect(describeActivity(e(4), en)).toBe('alice deleted project “Write docs” and 4 items in it');
		expect(describeActivity(e(3), cs)).toContain('3 položky');
		expect(describeActivity(e(7), cs)).toContain('7 položek');
	});

	it('describes assignee, label, relation and attachment changes', () => {
		const a = (from: string | null, to: string | null) =>
			entry({ action: 'task.assignee_changed', changes: { assignee: { from, to } } });
		expect(describeActivity(a(null, 'bob'), en)).toBe('alice assigned “Write docs” to bob');
		expect(describeActivity(a('ann', 'bob'), en)).toBe('alice reassigned “Write docs” from ann to bob');
		expect(describeActivity(a('ann', null), en)).toBe('alice unassigned ann from “Write docs”');
		expect(
			describeActivity(
				entry({ action: 'task.label_changed', changes: { label: { from: null, to: 'Bug' } } }),
				en
			)
		).toBe('alice added label Bug to “Write docs”');
		// A built-in label is shown in the reader's language, a personal one as typed.
		const builtin = entry({
			action: 'task.label_changed',
			changes: { label: { from: 'Urgent', to: null, fromKey: 'urgent', toKey: null } }
		});
		expect(describeActivity(builtin, cs)).toContain('Naléhavé');
		expect(describeActivity(builtin, en)).toContain('Urgent');
		expect(
			describeActivity(
				entry({
					action: 'task.relation_changed',
					changes: { relation: { from: null, to: { kind: 'blocks', taskId: 9, title: 'Deploy' } } }
				}),
				en
			)
		).toBe('alice added to “Write docs” the relation: blocks “Deploy”');
		expect(
			describeActivity(
				entry({ action: 'task.attachment_changed', changes: { attachment: { from: 'a.pdf', to: null } } }),
				en
			)
		).toBe('alice removed attachment a.pdf from “Write docs”');
	});

	it('reads project relation changes like task ones', () => {
		const rel = (to: unknown, from: unknown = null) =>
			entry({
				action: 'project.relation_changed',
				nodeType: 'project',
				nodeTitle: 'Home',
				changes: { relation: { from, to } }
			});
		expect(describeActivity(rel({ kind: 'blocked_by', projectId: 4, title: 'Garden' }), en)).toBe(
			'alice added to “Home” the relation: blocked by “Garden”'
		);
		expect(describeActivity(rel(null, { kind: 'related', projectId: 4, title: null }), en)).toBe(
			'alice removed from “Home” the relation: related “#4”'
		);
		expect(describeActivity(rel({ kind: 'related', title: null, hidden: true }), en)).toBe(
			'alice added to “Home” the relation: related “an item you cannot open”'
		);
	});

	it('reads public share links created and revoked, with the link and its expiry', () => {
		const link = { prefix: 'nos_ab12', expiresAt: '2026-12-31T22:59:59.999Z' };
		const created = entry({
			action: 'project.share_link_created',
			nodeType: 'project',
			nodeTitle: 'Home',
			changes: { link }
		});
		expect(describeActivity(created, en)).toBe('alice created a public link to project “Home”');
		expect(describeActivity(created, cs)).toBe('alice: vytvořen veřejný odkaz na projekt „Home“');
		expect(changeLines(created, en, date)).toEqual(['Link nos_ab12…', 'Expires 2026-12-31']);
		const revoked = entry({
			action: 'task.share_link_revoked',
			changes: { link: { prefix: 'nos_ab12', expiresAt: null } }
		});
		expect(describeActivity(revoked, en)).toBe('alice revoked a public link to task “Write docs”');
		expect(changeLines(revoked, en, date)).toEqual(['Link nos_ab12…']);
	});

	it('reads project sharing changes for people and teams, in both languages', () => {
		const share = (changes: Record<string, unknown>) =>
			entry({ action: 'project.share_changed', nodeType: 'project', nodeTitle: 'Home', changes });
		const bob = { type: 'user', id: 9, name: 'bob' };
		const added = share({ share: { from: null, to: 'write' }, target: bob, outsideTeam: true });
		expect(describeActivity(added, en)).toBe('alice shared project “Home” with bob (Write)');
		expect(describeActivity(added, cs)).toBe('alice: projekt „Home“ nasdílen uživateli bob (Zápis)');
		expect(changeLines(added, en, date)).toEqual(['Not a member of the project’s teams']);
		expect(describeActivity(share({ share: { from: 'read', to: 'admin' }, target: bob }), en)).toBe(
			'alice changed the access of bob to project “Home” from Read to Manager'
		);
		const team = share({ share: { from: 'read', to: null }, target: { type: 'team', id: 4, name: 'Ops' } });
		expect(describeActivity(team, en)).toBe('alice removed the access of team Ops to project “Home”');
		expect(changeLines(team, en, date)).toEqual([]);
	});

	it('falls back to a generic sentence for an unknown action', () => {
		expect(describeActivity(entry({ action: 'task.teleported' }), en)).toBe('alice changed “Write docs”');
	});
});

describe('changeLines', () => {
	it('shows field by field what changed, translating states and dates', () => {
		const e = entry({
			changes: {
				status: { from: 'open', to: 'done' },
				priority: { from: 1, to: 3 },
				dueDate: { from: null, to: '2026-12-01T00:00:00.000Z' },
				description: { from: 'a', to: 'b' }
			}
		});
		expect(changeLines(e, en, date)).toEqual([
			'Status: Open → Done',
			'Priority: Low → High',
			'Due date: — → 2026-12-01',
			'Description changed'
		]);
	});

	it('folds the repeat settings into one line and has none for archive or move', () => {
		const e = entry({
			changes: { repeatMode: { from: 'default', to: 'weekly' }, repeatAfter: { from: 1, to: 2 } }
		});
		expect(changeLines(e, en, date)).toEqual(['Repeat changed']);
		expect(changeLines(entry({ changes: { isArchived: { from: false, to: true } } }), en, date)).toEqual([]);
		expect(changeLines(entry({ action: 'task.created' }), en, date)).toEqual([]);
	});

	it('names the places of a move, and no more than the reader may know', () => {
		const moved = (from: number | null, to: number | null, parents: Record<number, string>) =>
			changeLines(entry({ changes: { parentId: { from, to } }, parents }), en, date);
		expect(moved(1, 2, { 1: 'Home', 2: 'Work' })).toEqual(['Parent: Home → Work']);
		expect(moved(null, 2, { 2: 'Work' })).toEqual(['Parent: — → Work']);
		expect(moved(1, 2, { 2: 'Work' })).toEqual(['Parent: an item you cannot open → Work']);
		expect(moved(1, 2, {})).toEqual([]);
	});

	it('says in words whether a date has a time and whether the task is a checklist', () => {
		const flag = { from: false, to: true };
		const day = { from: '2026-12-01', to: '2026-12-02T10:00:00.000Z' };
		expect(changeLines(entry({ changes: { dueHasTime: flag, isChecklist: flag } }), en, date)).toEqual([
			'Due at a time of day: no → yes',
			'Checklist: no → yes'
		]);
		expect(changeLines(entry({ changes: { dueHasTime: flag } }), cs, date)).toEqual([
			'Termín s časem: ne → ano'
		]);
		// The date itself shows it.
		expect(changeLines(entry({ changes: { dueDate: day, dueHasTime: flag } }), en, date)).toEqual([
			'Due date: 2026-12-01 → 2026-12-02'
		]);
	});

	it('leaves out what would read the same before and after', () => {
		const e = entry({ changes: { bucketId: { from: null, to: '' }, status: { from: 'open', to: 'done' } } });
		expect(changeLines(e, en, date)).toEqual(['Status: Open → Done']);
	});
});
