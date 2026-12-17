/** What an API token may do, weakest first: each scope includes the ones before it. */
export const TOKEN_SCOPES = ['read', 'add', 'write', 'archive', 'delete'] as const;

/** Ideas cannot be archived, so that scope is not offered for them. */
export const IDEA_SCOPES = TOKEN_SCOPES.filter((s) => s !== 'archive');

export type TokenScope = (typeof TOKEN_SCOPES)[number];

export const TOKEN_READ_ONLY = 'This API token is read-only';
export const TOKEN_NO_CHANGES = 'This API token cannot change existing data';
export const TOKEN_NO_ARCHIVING = 'This API token cannot archive';
export const TOKEN_NO_DELETING = 'This API token cannot delete, or restore from the trash';

/** The scope stored with a token; anything unknown counts as the weakest one. */
export function toTokenScope(value: unknown): TokenScope {
  return TOKEN_SCOPES.find((s) => s === value) ?? 'read';
}

/** Whether a token with `scope` may do what needs `needed`. */
export function scopeCovers(scope: unknown, needed: TokenScope): boolean {
  return TOKEN_SCOPES.indexOf(toTokenScope(scope)) >= TOKEN_SCOPES.indexOf(needed);
}

/** Why a token with `scope` was refused something that needs `needed`. */
export function scopeRefusal(scope: unknown, needed: TokenScope): string {
  if (toTokenScope(scope) === 'read') return TOKEN_READ_ONLY;
  if (needed === 'delete') return TOKEN_NO_DELETING;
  return needed === 'archive' ? TOKEN_NO_ARCHIVING : TOKEN_NO_CHANGES;
}
