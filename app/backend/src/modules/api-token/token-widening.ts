import type { ApprovalKind } from '../../common/agent-approval';
import type { TokenGrant } from '../../common/token-limit';
import { scopeCovers, type TokenScope } from '../../common/token-scope';

/** Everything that decides what a token may do. `scope` counts only when it is not limited. */
export interface TokenPowers {
  limited: boolean;
  scope: TokenScope;
  projects: ReadonlyMap<number, TokenGrant>;
  personal: TokenGrant | null;
  ideas: TokenScope | null;
  /** The limit that applies, per hour; 0: none. */
  changeLimit: number;
  approvalKinds: readonly ApprovalKind[];
}

const within = (after: TokenGrant, before: TokenGrant | null | undefined): boolean =>
  !!before && scopeCovers(before.scope, after.scope) && (before.comment || !after.comment);

/**
 * Whether changing a token from `before` to `after` could let it do anything it could not do before: that needs the
 * owner's password again, taking something away does not. When it cannot be told from the two lists alone (a new
 * project line may lie inside one listed already), the answer is yes.
 */
export function widensAccess(before: TokenPowers, after: TokenPowers): boolean {
  if (before.approvalKinds.some((k) => !after.approvalKinds.includes(k))) return true;
  const perHour = (limit: number) => limit || Infinity;
  if (perHour(after.changeLimit) > perHour(before.changeLimit)) return true;
  if (!after.limited) return before.limited || !scopeCovers(before.scope, after.scope);
  if (!before.limited) {
    const all: TokenGrant = { scope: before.scope, comment: scopeCovers(before.scope, 'write') };
    const grants = [...after.projects.values(), ...(after.personal ? [after.personal] : [])];
    return !grants.every((g) => within(g, all)) || (after.ideas !== null && !scopeCovers(before.scope, after.ideas));
  }
  if (after.personal && !within(after.personal, before.personal)) return true;
  if (after.ideas && !(before.ideas && scopeCovers(before.ideas, after.ideas))) return true;
  if ([...after.projects].some(([id, g]) => !within(g, before.projects.get(id)))) return true;
  // The closest listed project decides, so a removed line may have held a subproject below what a kept one allows.
  const removed = [...before.projects].filter(([id]) => !after.projects.has(id)).map(([, g]) => g);
  return removed.some((r) => [...after.projects.values()].some((kept) => !within(kept, r)));
}
