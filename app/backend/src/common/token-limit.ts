import { scopeCovers, TOKEN_SCOPES, type TokenScope } from './token-scope';

export const TOKEN_LIMITED = 'This API token is limited to chosen projects and cannot do this';
export const TOKEN_NO_COMMENTS = 'This API token cannot comment';

/** What a limited token may do in one project (and everything below it), or with personal tasks. */
export interface TokenGrant {
  scope: TokenScope;
  /** Commenting is separate from the scope: a comment is the easiest way to carry something out of a project. */
  comment: boolean;
}

/** What a token limited to chosen projects may reach. Nothing in it means nothing at all, never everything. */
export interface TokenLimit {
  /** By project id; a subproject follows the closest project above it that is listed. */
  projects: ReadonlyMap<number, TokenGrant>;
  /** Tasks outside any project (the Inbox included). */
  personal: TokenGrant | null;
  ideas: TokenScope | null;
}

/**
 * What a route is about, for limited tokens (@LimitedTokens()):
 *  - `nodes`: projects, tasks and what hangs on them; NodeAccessService checks the very project;
 *  - `comments`: writing a comment, which needs the project's own permission for it;
 *  - `ideas`: the user's ideas;
 *  - `open`: harmless without any project (who am I, label names), reading only.
 */
export type TokenArea = 'nodes' | 'comments' | 'ideas' | 'open';

/** What a request needs of the project it touches. */
export type TokenNeed = TokenScope | 'comment';

export function grantCovers(grant: TokenGrant, need: TokenNeed): boolean {
  return need === 'comment' ? grant.comment : scopeCovers(grant.scope, need);
}

const grantsOf = (limit: TokenLimit) => [...limit.projects.values(), ...(limit.personal ? [limit.personal] : [])];

/** The strongest scope the limited token has anywhere in the area; null: it has nothing there. */
export function strongestScope(limit: TokenLimit, area: TokenArea): TokenScope | null {
  if (area === 'open') return 'read';
  if (area === 'ideas') return limit.ideas;
  const scopes = grantsOf(limit).map((g) => TOKEN_SCOPES.indexOf(g.scope));
  return scopes.length ? TOKEN_SCOPES[Math.max(...scopes)] : null;
}

/**
 * Whether the limited token could do what needs `needed` somewhere in the area. Only the first check:
 * which project it is about is checked by NodeAccessService.
 */
export function areaAllows(limit: TokenLimit, area: TokenArea, needed: TokenScope): boolean {
  if (area === 'comments') return grantsOf(limit).some((g) => g.comment);
  const strongest = strongestScope(limit, area);
  return strongest !== null && scopeCovers(strongest, needed);
}
