import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AuthUser } from '../../common/auth-user';
import { assertSteppedUp } from '../../common/step-up';
import { SessionService } from '../session/session.service';
import { UserRole } from '../user/user-role.enum';
import { Team } from './team.entity';
import { TeamMember, TeamRole } from '../team-member/team-member.entity';

/** What a user may do with one team, ordered. */
export enum TeamLevel {
  NONE = 0,
  MEMBER = 1,
  MANAGER = 2,
}

/**
 * Single source of truth for "who may do what with a team".
 *
 * - member: may view the team and its members.
 * - manager: additionally edits the team, adds/removes regular members and deletes the team.
 *   Only for that one team; it grants nothing on projects (those have their own permissions).
 * - app admin: manager of every team, and the only one who changes who is a manager. That override is an admin
 *   power like `/admin/*`: never through an API token (a token sees only the admin's own memberships), and a change
 *   it alone allows needs a recent step-up (403 STEP_UP_REQUIRED). Reading in a session stays free.
 * - `teams.ownerId` (the creator) grants nothing by itself.
 */

/** Who is asking: the session or API token behind the request. */
export type TeamUser = Pick<AuthUser, 'userId' | 'role' | 'sessionId' | 'apiTokenId'>;
@Injectable()
export class TeamAccessService {
  constructor(
    @InjectRepository(Team)
    private readonly teamRepository: Repository<Team>,
    @InjectRepository(TeamMember)
    private readonly memberRepository: Repository<TeamMember>,
    private readonly sessions: SessionService,
  ) {}

  /** What the user's own membership gives (no admin override). */
  private async memberLevel(userId: number, teamId: number): Promise<TeamLevel> {
    const row = await this.memberRepository.findOne({
      where: { team: { id: teamId }, user: { id: userId } },
    });
    if (!row) return TeamLevel.NONE;
    return row.role === TeamRole.MANAGER ? TeamLevel.MANAGER : TeamLevel.MEMBER;
  }

  /** Whether the admin override applies: the app admin, in a signed-in session (never an API token). */
  isAdminSession(user: TeamUser): boolean {
    return user.role === UserRole.ADMIN && user.apiTokenId == null;
  }

  async level(user: TeamUser, teamId: number): Promise<TeamLevel> {
    if (this.isAdminSession(user)) return TeamLevel.MANAGER;
    return this.memberLevel(user.userId, teamId);
  }

  /**
   * 404 for an unknown team or one the user is not in (so ids cannot be probed), 403 for a member lacking the level.
   * A change that only the admin override allows needs a recent step-up.
   */
  async assert(user: TeamUser, teamId: number, needed: TeamLevel): Promise<void> {
    if (!(await this.teamRepository.exists({ where: { id: teamId } }))) throw new NotFoundException();
    if (this.isAdminSession(user)) {
      if (needed >= TeamLevel.MANAGER && (await this.memberLevel(user.userId, teamId)) < needed) {
        await assertSteppedUp(this.sessions, user);
      }
      return;
    }
    const level = await this.memberLevel(user.userId, teamId);
    if (level === TeamLevel.NONE) throw new NotFoundException();
    if (level < needed) throw new ForbiddenException();
  }

  /** Admin-only team actions (appointing or removing a manager): a session with a recent step-up. */
  async assertAdminAction(user: TeamUser): Promise<void> {
    if (!this.isAdminSession(user))
      throw new ForbiddenException('Admin actions require an interactive login, not an API token');
    await assertSteppedUp(this.sessions, user);
  }

  assertView(user: TeamUser, teamId: number) {
    return this.assert(user, teamId, TeamLevel.MEMBER);
  }
  assertManage(user: TeamUser, teamId: number) {
    return this.assert(user, teamId, TeamLevel.MANAGER);
  }
}
