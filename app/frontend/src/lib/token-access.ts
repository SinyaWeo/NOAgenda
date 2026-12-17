import type { ApiTokenInfo, TokenGrant, TokenProjectOption, TokenScope } from '#lib/types.js';

/** '' stands for "no access" in a select. */
export type ScopeChoice = TokenScope | '';

/** What a token may do, as edited in the form (`TokenAccessFields.svelte`). */
export interface TokenAccessForm {
	limited: boolean;
	/** For a token that is not limited. */
	scope: TokenScope;
	projects: (TokenGrant & { projectId: number; name: string | null })[];
	personal: { scope: ScopeChoice; comment: boolean };
	ideas: ScopeChoice;
}

export function newTokenAccess(): TokenAccessForm {
	return { limited: false, scope: 'read', projects: [], personal: { scope: '', comment: false }, ideas: '' };
}

export function tokenAccessOf(token: ApiTokenInfo): TokenAccessForm {
	return {
		limited: token.limited,
		scope: token.scope ?? 'read',
		projects: token.projects.map((p) => ({ ...p })),
		personal: token.personal ? { ...token.personal } : { scope: '', comment: false },
		ideas: token.ideas ?? ''
	};
}

/** The body of `POST /tokens` and `PUT /tokens/:id/access`. */
export function tokenAccessPayload(form: TokenAccessForm) {
	if (!form.limited) return { limited: false, scope: form.scope };
	const { scope, comment } = form.personal;
	return {
		limited: true,
		projects: form.projects.map(({ projectId, scope, comment }) => ({ projectId, scope, comment })),
		personal: scope ? { scope, comment } : null,
		ideas: form.ideas || null
	};
}

/** A limited token with nothing chosen: it could do nothing, and the API refuses it. */
export function isEmptyAccess(form: TokenAccessForm): boolean {
	return form.limited && !form.projects.length && !form.personal.scope && !form.ideas;
}

/**
 * Whether a limited token could carry something private to where other people see it: it reads something only
 * the user sees, and can write or comment in a project others see too. A project follows the closest chosen
 * one at or above it.
 */
export function canLeak(form: TokenAccessForm, options: TokenProjectOption[]): boolean {
	if (!form.limited) return false;
	const byId = new Map(options.map((o) => [o.id, o]));
	const chosen = new Map(form.projects.map((p) => [p.projectId, p]));
	let readsPrivate = form.personal.scope !== '' || form.ideas !== '';
	let writesShared = false;
	for (const option of options) {
		const seen = new Set<number>();
		let at: TokenProjectOption | undefined = option;
		while (at && !chosen.has(at.id) && !seen.has(at.id)) {
			seen.add(at.id);
			at = byId.get(at.parentId ?? -1);
		}
		const grant = at && chosen.get(at.id);
		if (!grant) continue;
		if (!option.shared) readsPrivate = true;
		else if (grant.scope !== 'read' || grant.comment) writesShared = true;
	}
	return readsPrivate && writesShared;
}
