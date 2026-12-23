import { MultiUserOnly } from '../../common/decorators/multi-user-only.decorator';
import type { AuthRequest } from '../../common/auth-user';
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Request,
  ForbiddenException,
  UseGuards,
} from '@nestjs/common';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { AddProjectTeamDto, SetPermissionDto } from '../project-user/dto/project-sharing.dto';
import { Access, NodeAccessService } from '../node/node-access.service';
import { NodeService } from '../node/node.service';
import { ProjectTeamService } from './project-team.service';
import { ProjectTeam } from './project-team.entity';
import { Permission } from '../project-user/project-user.entity';
import { DomainEvents } from '../../common/domain-events';
import { OUTSIDE_TEAM_SHARE, auditShareChange } from '../project-user/share-audit';

@MultiUserOnly()
@Controller('projects/:projectId/teams')
export class ProjectTeamController {
  constructor(
    private readonly projectTeamService: ProjectTeamService,
    private readonly access: NodeAccessService,
    private readonly nodes: NodeService,
    private readonly events: DomainEvents,
  ) {}

  private audit(
    projectId: number,
    actorId: number,
    teamId: number,
    grant: ProjectTeam | null,
    from: Permission | null,
    to: Permission | null,
    outsideTeam = false,
  ): Promise<void> {
    return auditShareChange(this.events, this.nodes, {
      projectId,
      actorId,
      target: { type: 'team', id: teamId, name: grant?.team?.name ?? null },
      from,
      to,
      outsideTeam,
    });
  }

  @Get()
  async findAll(@Param('projectId') projectId: number, @Request() req: AuthRequest): Promise<ProjectTeam[]> {
    await this.access.assertProject(req.user.userId, Number(projectId), Access.ADMIN);
    return this.projectTeamService.findByProject(projectId);
  }

  /**
   * Only a team the caller belongs to: its members are the people the caller works with. A Manager may add only
   * a team that already has a grant here or on a project above it; any other team needs the owner (a team the
   * Manager runs could take in anyone afterwards).
   */
  // A lasting channel (it would keep working after the token is revoked): interactive sessions only.
  @Post()
  @UseGuards(NoApiTokenGuard)
  async add(
    @Param('projectId') projectId: number,
    @Body() body: AddProjectTeamDto,
    @Request() req: AuthRequest,
  ): Promise<ProjectTeam> {
    const pid = Number(projectId);
    const teamId = Number(body.teamId);
    await this.access.assertProject(req.user.userId, pid, Access.ADMIN);
    if (!(await this.projectTeamService.canUseTeam(req.user.userId, teamId))) throw new ForbiddenException();
    const outside = !(await this.access.teamInProjectTeams(teamId, pid));
    if (outside && !(await this.access.ownsProjectTree(req.user.userId, pid)))
      throw new ForbiddenException(OUTSIDE_TEAM_SHARE);
    const entry = await this.projectTeamService.add(projectId, body.teamId, body.permission);
    const saved = await this.projectTeamService.findOne(pid, teamId);
    await this.audit(
      pid,
      req.user.userId,
      teamId,
      saved,
      null,
      saved?.permission ?? body.permission ?? Permission.READ,
      outside,
    );
    return entry;
  }

  // A lasting channel (it would keep working after the token is revoked): interactive sessions only.
  @Put(':teamId')
  @UseGuards(NoApiTokenGuard)
  async update(
    @Param('projectId') projectId: number,
    @Param('teamId') teamId: number,
    @Body() body: SetPermissionDto,
    @Request() req: AuthRequest,
  ): Promise<void> {
    const pid = Number(projectId);
    const tid = Number(teamId);
    await this.access.assertProject(req.user.userId, pid, Access.ADMIN);
    const grant = await this.projectTeamService.findOne(pid, tid);
    if (!grant || grant.permission === body.permission) return;
    await this.projectTeamService.update(pid, tid, body.permission);
    await this.audit(pid, req.user.userId, tid, grant, grant.permission, body.permission);
  }

  @Delete(':teamId')
  async remove(
    @Param('projectId') projectId: number,
    @Param('teamId') teamId: number,
    @Request() req: AuthRequest,
  ): Promise<void> {
    const pid = Number(projectId);
    const tid = Number(teamId);
    await this.access.assertProject(req.user.userId, pid, Access.ADMIN);
    const grant = await this.projectTeamService.findOne(pid, tid);
    if (!grant) return;
    await this.projectTeamService.remove(pid, tid);
    await this.audit(pid, req.user.userId, tid, grant, grant.permission, null);
  }
}
