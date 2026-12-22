import { z } from 'zod';
import type { TokenProposalView } from '../../agent-approval/agent-approval.service';
import { PROPOSAL_STATUSES } from '../../agent-approval/dto/agent-approval.dto';
import { formatLocalDate } from '../mcp-dates';
import { defineTool, type McpTool } from '../mcp-tool';
import type { Json } from '../mcp-views';
import { id } from './fields';

/** A proposal as the agent sees it: what became of it, dates in the user's zone. */
function proposalView(p: Json<TokenProposalView>, timeZone: string) {
  const at = (d: string | null) => formatLocalDate(d, true, timeZone) ?? null;
  return {
    proposalId: p.proposalId,
    kind: p.kind,
    status: p.status,
    ...(p.result ? { result: p.result } : {}),
    ...(p.reason ? { rejectedBecause: p.reason } : {}),
    askedAt: at(p.createdAt),
    ...(p.status === 'pending' ? { expiresAt: at(p.expiresAt) } : { answeredAt: at(p.decidedAt) }),
  };
}

const getApproval = defineTool({
  name: 'get_approval',
  title: 'What became of a change waiting for approval',
  area: 'open',
  description:
    'The state of a change the user had to approve (a tool answered waitingForApproval): pending, done (with the ' +
    'id of what it created, if any), failed (why), rejected (maybe with the user’s reason) or expired.',
  input: z.strictObject({ proposalId: id('The proposalId the tool answered') }),
  run: async ({ proposalId }, { api, timeZone }) =>
    proposalView(await api.get<Json<TokenProposalView>>(`/approvals/mine/${proposalId}`), timeZone),
});

const listApprovals = defineTool({
  name: 'list_approvals',
  title: 'Changes waiting for approval',
  area: 'open',
  description: 'The changes this connection asked the user to approve, newest first, with what became of each.',
  input: z.strictObject({ status: z.enum(PROPOSAL_STATUSES).optional() }),
  run: async ({ status }, { api, timeZone }) =>
    (await api.get<Json<TokenProposalView>[]>('/approvals/mine', { status })).map((p) => proposalView(p, timeZone)),
});

export const APPROVAL_TOOLS: McpTool[] = [getApproval, listApprovals];
