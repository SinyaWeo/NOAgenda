import { isEncrypted, secretBox } from './secret-box';
import { sha256 } from './tokens';

/**
 * The pass that lets an approved proposal be carried out: sealed (encrypted and authenticated with SECRETS_KEY),
 * for one request only (method, path and body), for a minute, and used once (`AgentApprovalService.claim`).
 * It is made when the owner approves, sent by the app to itself over loopback, and never shown to anyone.
 */
export interface ApprovalTicket {
  proposalId: number;
  tokenId: number;
  method: string;
  path: string;
  /** SHA-256 of `canonicalBody`. */
  body: string;
  /** Epoch ms. */
  expiresAt: number;
}

export const TICKET_TTL_MS = 60 * 1000;
const CONTEXT = 'agent.approval';

/** The body as it is stored and compared: the parsed JSON written out again (null without one). */
export function canonicalBody(body: unknown): string | null {
  return body !== null && typeof body === 'object' ? JSON.stringify(body) : null;
}

export function sealTicket(
  t: { proposalId: number; tokenId: number; method: string; path: string; body: string | null },
  now = Date.now(),
): string {
  const ticket: ApprovalTicket = {
    proposalId: t.proposalId,
    tokenId: t.tokenId,
    method: t.method.toUpperCase(),
    path: t.path,
    body: sha256(t.body ?? ''),
    expiresAt: now + TICKET_TTL_MS,
  };
  return secretBox().encrypt(JSON.stringify(ticket), CONTEXT);
}

/** The ticket, if it is genuine, unexpired and made for exactly this request; otherwise null. */
export function openTicket(
  sealed: string,
  req: { method: string; originalUrl: string; body?: unknown },
  now = Date.now(),
): ApprovalTicket | null {
  // decrypt() passes plain text through (legacy column values): a forged, unencrypted ticket must not.
  if (!isEncrypted(sealed)) return null;
  let ticket: ApprovalTicket;
  try {
    ticket = JSON.parse(secretBox().decrypt(sealed, CONTEXT)) as ApprovalTicket;
  } catch {
    return null;
  }
  if (typeof ticket?.proposalId !== 'number' || typeof ticket.tokenId !== 'number') return null;
  if (!(ticket.expiresAt > now)) return null;
  if (ticket.method !== String(req.method).toUpperCase() || ticket.path !== req.originalUrl) return null;
  if (ticket.body !== sha256(canonicalBody(req.body) ?? '')) return null;
  return ticket;
}
