import { MultiUserOnly } from '../../common/decorators/multi-user-only.decorator';
import type { AuthRequest } from '../../common/auth-user';
import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  Request,
  NotFoundException,
  ForbiddenException,
  UseGuards,
} from '@nestjs/common';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { TeamMemberService } from './team-member.service';
import { TeamService } from '../team/team.service';
import { TeamAccessService } from '../team/team-access.service';
import { TeamMember, TeamRole } from './team-member.entity';
import { AddTeamMemberDto } from './dto/team-member.dto';
import { NotificationService } from '../notification/notification.service';
import { UserRole } from '../user/user-role.enum';
import { orConflict } from '../../common/db-errors';

@MultiUserOnly()
@Controller('team-members')
export class TeamMemberController {
  constructor(
    private readonly teamMemberService: TeamMemberService,
    private readonly teamService: TeamService,
    private readonly teamAccess: TeamAccessService,
    private readonly notifications: NotificationService,
  ) {}

  @Get()
  async findAll(@Query('teamId') teamId: string | undefined, @Request() req: AuthRequest): Promise<TeamMember[]> {
    if (teamId) {
      await this.teamAccess.assertView(req.user, Number(teamId));
      return this.teamMemberService.findAll(Number(teamId));
    }
    // Without a teamId filter, scope to the teams the caller belongs to (filtered in SQL)
    const accessibleTeams = await this.teamService.findAll(req.user.userId);
    return this.teamMemberService.findByTeamIds(accessibleTeams.map((t) => t.id));
  }

  /**
   * A manager adds regular members to their own team. That opens the team's projects to them for good (it outlives an
   * API token), so interactive sessions only.
   */
  @Post()
  @UseGuards(NoApiTokenGuard)
  async add(@Body() body: AddTeamMemberDto, @Request() req: AuthRequest): Promise<TeamMember> {
    await this.teamAccess.assertManage(req.user, body.teamId);
    const added = await orConflict(
      this.teamMemberService.add(body.userId, body.teamId),
      'That user is already in the team',
    );
    const team = await this.teamService.findById(body.teamId);
    void this.notifications.notify({
      type: 'team_added',
      recipients: [body.userId],
      actorId: req.user.userId,
      actorName: req.user.username,
      nodeId: null,
      teamId: body.teamId,
      kind: 'team',
      title: team?.name ?? '',
    });
    return added;
  }

  /**
   * A manager removes regular members; removing a manager is up to the app admin. Anybody may leave a team themselves,
   * signed in (a token does not take its user's access away), except its last manager.
   */
  @Delete(':id')
  async remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    const member = await this.teamMemberService.findById(Number(id));
    if (!member) throw new NotFoundException();
    if (member.user.id === req.user.userId && !req.user.viaApiToken) return this.teamMemberService.remove(member);
    await this.teamAccess.assertManage(req.user, member.team.id);
    if (member.role === TeamRole.MANAGER) {
      if (req.user.role !== UserRole.ADMIN) throw new ForbiddenException('Only an admin can remove a manager');
      await this.teamAccess.assertAdminAction(req.user);
    }
    return this.teamMemberService.remove(member);
  }
}
