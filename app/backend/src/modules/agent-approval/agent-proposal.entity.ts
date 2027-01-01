import { Column, Entity, ForeignKey, Index } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import type { ApprovalKind } from '../../common/agent-approval';
import { ApiToken } from '../api-token/api-token.entity';
import { User } from '../user/user.entity';

/**
 * - `pending`: waits for the owner;
 * - `running`: approved, being carried out (a moment; one left over from a crash turns `failed`);
 * - `done` / `failed`: carried out, with `result`;
 * - `rejected` by the owner (or the token was deleted), `expired` unanswered.
 */
export type ProposalStatus = 'pending' | 'running' | 'done' | 'failed' | 'rejected' | 'expired';

/** What the owner is shown before deciding; made when the proposal is, from what the owner may see. */
export interface ProposalSummary {
  /** The task, project or idea it is about (for `bulk`: the first one). */
  item?: { id: number; type: string; title: string };
  /** `delete` of one document: its title; `item` is what it belongs to. */
  document?: string;
  /** `delete`, `share`: how many tasks and subprojects go along. */
  below?: number;
  /**
   * `move`: from where to where; null = personal (outside any project). A move that stays in its place but opens the
   * item to someone names the task or subproject it lands under.
   */
  from?: { id: number; name: string } | null;
  to?: { id: number; name: string } | null;
  /** `comment`: the whole text. */
  text?: string;
  /** `share`: who would be able to see it. */
  person?: { id: number; username: string; name: string | null };
  /** How many people besides the owner can see it where it ends up (`move`, `comment`). */
  audience?: number;
  /** `bulk`: how many tasks, the first titles, and what changes. */
  count?: number;
  titles?: string[];
  fields?: Record<string, unknown>;
  dates?: {
    id: number;
    title: string;
    from: { start: string | null; due: string | null };
    to: { start: string | null; due: string | null };
  }[];
}

/**
 * What the summary was true for. The proposal can be approved only while it still is (`ApprovalRiskService.stillSo`),
 * so the owner never approves more than they were shown. Never returned by the API.
 */
export interface ProposalBasis {
  /** A fingerprint of each task, project or idea it is about (`nodeVersion`), by id. */
  nodes: Record<string, string>;
  /** The version of each document it is about, by id. */
  documents?: Record<string, number>;
  /** A fingerprint of which live tasks and subprojects are at or below them (`delete`, `move`, `share`). */
  tree?: string;
  /** Who besides the owner could read it under `parentId` (null: at the top level): nobody may have been added. */
  readers?: { parentId: number | null; ids: number[] };
}

/** What came of carrying it out. */
export interface ProposalResult {
  status: number;
  /** The id of what it created, if it created something. */
  id?: number;
  /** Why it failed (the API's message). */
  message?: string;
}

/**
 * A risky request of an API token, kept until the token's owner approves it (it is then sent again, as the token,
 * with a one-time ticket) or rejects it. Only the owner sees the request itself; the token sees its status.
 */
@Entity('agent_proposals')
@Index('IDX_agent_proposals_user', ['userId', 'status'])
@Index('IDX_agent_proposals_token', ['apiTokenId', 'status'])
export class AgentProposal extends BaseEntity {
  @ForeignKey(() => User, { name: 'FK_agent_proposals_userId', onDelete: 'CASCADE' })
  @Column()
  userId!: number;

  /** Null once the token is deleted (its pending proposals are rejected then). */
  @ForeignKey(() => ApiToken, { name: 'FK_agent_proposals_apiTokenId', onDelete: 'SET NULL' })
  @Column({ type: 'int', nullable: true })
  apiTokenId!: number | null;

  /** The token's name when it asked: free text, always shown with "API token of <user>". */
  @Column({ type: 'varchar', length: 100 })
  apiTokenName!: string;

  @Column({ type: 'varchar', length: 10 })
  kind!: ApprovalKind;

  @Column({ type: 'varchar', length: 10 })
  method!: string;

  /** Path and query as sent. */
  @Column({ type: 'varchar', length: 1000 })
  path!: string;

  /** The JSON body as sent (null without one). User content: shown to the owner only. */
  @Column({ type: 'json', nullable: true })
  body!: unknown;

  @Column({ type: 'json' })
  summary!: ProposalSummary;

  /** Approving is refused once this no longer holds. */
  @Column({ type: 'json' })
  versions!: ProposalBasis;

  @Column({ type: 'varchar', length: 10, default: 'pending' })
  status!: ProposalStatus;

  @Column({ type: 'json', nullable: true })
  result!: ProposalResult | null;

  /** The owner's reason for rejecting it, shown to the agent. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  reason!: string | null;

  @Column({ type: 'datetime' })
  expiresAt!: Date;

  @Column({ type: 'datetime', nullable: true })
  decidedAt!: Date | null;

  /** Set when its approval ticket was used: a ticket works once. */
  @Column({ type: 'datetime', nullable: true })
  ticketUsedAt!: Date | null;
}
