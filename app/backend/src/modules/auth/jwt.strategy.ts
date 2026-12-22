import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy, StrategyOptionsWithoutRequest, VerifyCallback } from 'passport-jwt';
import type { Request } from 'express';
import type { AuthUser } from '../../common/auth-user';
import { SessionService } from '../session/session.service';
import { ApiTokenService, API_TOKEN_PREFIX, type ApiTokenUser } from '../api-token/api-token.service';
import { UserRole } from '../user/user-role.enum';
import { APPROVAL_HEADER } from '../../common/agent-approval';
import { openTicket } from '../../common/approval-ticket';

type TokenResolver = (raw: string) => Promise<AuthUser | null>;
type ApprovalResolver = (ticket: string, req: Request) => Promise<AuthUser | null>;

/** What `req.user` holds for a request made with an API token. */
function tokenUser(u: ApiTokenUser): AuthUser {
  return {
    userId: u.id,
    username: u.username,
    role: u.role as UserRole,
    apiTokenId: u.tokenId,
    apiTokenScope: u.scope,
    apiTokenName: u.tokenName,
    apiTokenChanges: u.changes,
    apiTokenApprovals: u.approvals,
    ...(u.limit ? { apiTokenLimit: u.limit } : {}),
    viaApiToken: true,
    mfaMissing: u.mfaMissing,
  };
}

/**
 * passport-jwt, extended so `Authorization: Bearer noa_...` API tokens are accepted
 * through the same 'jwt' guard that protects every route, and so is the approval ticket with which the app carries
 * out a proposal the token's owner approved (as that token, for that one request only).
 */
class JwtOrApiTokenStrategy extends Strategy {
  private readonly resolveApiToken: TokenResolver;
  private readonly resolveApproval: ApprovalResolver;

  constructor(
    options: StrategyOptionsWithoutRequest & { resolveApiToken: TokenResolver; resolveApproval: ApprovalResolver },
    verify: VerifyCallback,
  ) {
    super(options, verify);
    this.resolveApiToken = options.resolveApiToken;
    this.resolveApproval = options.resolveApproval;
  }

  authenticate(req: Request, options?: unknown): void {
    const ticket = req.headers[APPROVAL_HEADER];
    if (ticket !== undefined) {
      // Never together with another credential, and never more than one.
      if (typeof ticket !== 'string' || req.headers.authorization) return this.fail('Invalid approval', 401);
      this.settle(this.resolveApproval(ticket, req), 'Invalid approval');
      return;
    }
    const raw = ExtractJwt.fromAuthHeaderAsBearerToken()(req);
    if (raw?.startsWith(API_TOKEN_PREFIX)) {
      this.settle(this.resolveApiToken(raw), 'Invalid API token');
      return;
    }
    super.authenticate(req, options);
  }

  private settle(found: Promise<AuthUser | null>, refusal: string): void {
    found.then((u) => (u ? this.success(u) : this.fail(refusal, 401))).catch((err) => this.error(err));
  }
}

@Injectable()
export class JwtStrategy extends PassportStrategy(JwtOrApiTokenStrategy, 'jwt') {
  constructor(
    private readonly sessions: SessionService,
    apiTokens: ApiTokenService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_SECRET as string,
      algorithms: ['HS256'],
      resolveApiToken: async (raw: string) => {
        const u = await apiTokens.authenticate(raw);
        return u ? tokenUser(u) : null;
      },
      // The ticket must be genuine and made for this very request; whether it is still unused is checked (and
      // recorded) by AgentApprovalGuard.
      resolveApproval: async (sealed: string, req: Request) => {
        const ticket = openTicket(sealed, req);
        const u = ticket && (await apiTokens.authenticateById(ticket.tokenId));
        return u ? { ...tokenUser(u), approvalProposalId: ticket.proposalId } : null;
      },
    });
  }

  /**
   * Runs after the signature/expiry check. The token is only good while its session
   * exists, and the role always comes from the database, never from the token.
   */
  async validate(payload: { sub?: number; sid?: number }): Promise<AuthUser> {
    if (!payload?.sub || !payload?.sid) throw new UnauthorizedException();
    const user = await this.sessions.findUserForSession(payload.sid, payload.sub);
    if (!user) throw new UnauthorizedException();
    return {
      userId: user.id,
      username: user.username,
      role: user.role as UserRole,
      sessionId: payload.sid,
      mfaMissing: user.mfaMissing,
    };
  }
}
