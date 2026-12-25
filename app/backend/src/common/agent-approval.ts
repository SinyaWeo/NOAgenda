/**
 * Risky actions an API token (an agent) may only propose: its owner approves or rejects them in the app.
 *  - `delete`: a task, project or idea to the trash;
 *  - `move`: a task, project or idea that leaves its project or lands in another one (personal → project too), or
 *    that someone new could read where it lands (below a personal task or a subproject shared with them);
 *  - `comment`: a comment someone besides the token's owner can read;
 *  - `bulk`: more than `BULK_APPROVAL_OVER` tasks changed in one request;
 *  - `share`: assigning a personal task to someone who cannot see it yet (that opens it to them).
 */
export const APPROVAL_KINDS = ['delete', 'move', 'comment', 'bulk', 'share'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

/** A bulk change of more tasks than this waits for approval. */
export const BULK_APPROVAL_OVER = 10;

/** How long a proposal waits for its answer. */
export const PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;

/** Open proposals one token may have at a time. */
export const MAX_OPEN_PROPOSALS = 20;

/** The header that carries an approval ticket on the replay of an approved request (never a credential otherwise). */
export const APPROVAL_HEADER = 'x-agent-approval';

export const APPROVAL_REQUIRED =
  'This waits for the approval of the token’s owner in NOAgenda. Nothing has been changed yet. Do not retry or ' +
  'try another way: tell the user, and check the result later (GET /approvals/mine/{proposalId}).';
export const TOO_MANY_PROPOSALS =
  'This API token has too many proposals waiting for approval. Wait until its owner answers them in NOAgenda.';

/** What a token asks approval for: stored null (tokens from before, and the default) means all kinds. */
export function effectiveApprovalKinds(stored: unknown): ApprovalKind[] {
  let value = stored;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      value = null;
    }
  }
  if (!Array.isArray(value)) return [...APPROVAL_KINDS];
  return APPROVAL_KINDS.filter((k) => value.includes(k));
}

/** How a list of kinds is stored: all of them as null, so kinds added later are switched on for it too. */
export function storedApprovalKinds(kinds: readonly ApprovalKind[] | null): ApprovalKind[] | null {
  if (kinds === null) return null; // all of them, as in the database
  const set = new Set(kinds);
  return APPROVAL_KINDS.every((k) => set.has(k)) ? null : APPROVAL_KINDS.filter((k) => set.has(k));
}
