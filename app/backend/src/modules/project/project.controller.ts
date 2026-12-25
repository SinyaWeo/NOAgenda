import type { AuthRequest } from '../../common/auth-user';
import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  NotFoundException,
  ForbiddenException,
  Request,
} from '@nestjs/common';
import type { TokenScope } from '../../common/token-scope';
import { INTERACTIVE_ONLY } from '../auth/no-api-token.guard';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { NeedsApproval } from '../../common/decorators/needs-approval.decorator';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { NodeRevisionService } from '../node-revision/node-revision.service';
import { ProjectService } from './project.service';
import { Node } from '../node/node.entity';
import { Permission } from '../project-user/project-user.entity';
import { Access, NodeAccessService } from '../node/node-access.service';
import type { ArchivedRoot } from '../node/node-sql';
import { normalizeParentRefs } from '../node/node-payload';
import { ArchiveQueryDto, archiveScope, ProjectCreateDto, ProjectUpdateDto } from '../node/dto/node.dto';
import { ProjectTeamService } from '../project-team/project-team.service';
import { AppSettingsService } from '../app-settings/app-settings.service';
import { NOT_IN_SINGLE_USER_MODE } from '../../common/guards/single-user-mode.guard';
import { UserService } from '../user/user.service';
import type { User } from '../user/user.entity';
import { DomainEvents } from '../../common/domain-events';
import { auditShareChange, OUTSIDE_TEAM_SHARE } from '../project-user/share-audit';

/** Who owns a project, as shown to the people it is shared with. */
type OwnerSummary = Pick<User, 'id' | 'username' | 'name' | 'avatarUrl'>;
/** A project as returned to the caller: their permission, and the owner when it is someone else. */
type ProjectView = Node & {
  access?: Permission;
  canRemove?: boolean;
  /** The project is shared with the caller directly, so they can leave it. */
  canLeave?: boolean;
  owner?: OwnerSummary;
  archivedRoot?: ArchivedRoot | null;
  /** What the API token may do there, when it is limited to chosen projects. */
  tokenScope?: TokenScope;
  /** Who wrote the description (see NodeRevisionService.descriptionBy); only on a single project. */
  descriptionBy?: { id: number; username: string | null } | null;
};

@LimitedTokens('nodes')
@Controller('projects')
export class ProjectController {
  constructor(
    private readonly projectService: ProjectService,
    private readonly access: NodeAccessService,
    private readonly projectTeams: ProjectTeamService,
    private readonly appSettings: AppSettingsService,
    private readonly users: UserService,
    private readonly events: DomainEvents,
    private readonly revisions: NodeRevisionService,
  ) {}

  /**
   * Name the owner on every project the caller does not own, so a project shared with them cannot pass
   * for someone else's (e.g. a copy renamed to match the team's original).
   */
  private async withOwners(projects: ProjectView[], userId: number): Promise<ProjectView[]> {
    const foreign = projects.filter((p) => p.ownerId != null && p.ownerId !== userId);
    const owners = await this.users.summaries(foreign.map((p) => p.ownerId as number));
    for (const p of foreign) p.owner = owners.get(p.ownerId as number);
    return projects;
  }

  private async withTokenScope(projects: ProjectView[], userId: number): Promise<ProjectView[]> {
    const scopes = await this.access.tokenScopes(
      userId,
      projects.map((p) => p.id),
    );
    if (scopes) for (const p of projects) p.tokenScope = scopes.get(p.id);
    return projects;
  }

  @Get()
  async findAll(@Request() req: AuthRequest, @Query() q: ArchiveQueryDto): Promise<ProjectView[]> {
    const projects: ProjectView[] = await this.projectService.findAll(req.user.userId, archiveScope(q));
    // So that nobody is offered what they may not do, such as adding a task to a project they can only read.
    const permissions = await this.access.projectPermissions(req.user.userId, projects);
    for (const p of projects) p.access = permissions.get(p.id);
    return this.withTokenScope(await this.withOwners(projects, req.user.userId), req.user.userId);
  }

  @Get('stats')
  async getStats(@Request() req: AuthRequest): Promise<Record<number, { total: number; done: number }>> {
    return this.projectService.getTaskStats(await this.projectService.visibleIds(req.user.userId));
  }

  @Get(':id')
  async findById(@Param('id') id: number, @Request() req: AuthRequest): Promise<ProjectView> {
    await this.access.assertProject(req.user.userId, Number(id), Access.READ);
    const project: ProjectView | null = await this.projectService.findById(id);
    if (!project) throw new NotFoundException();
    // The caller's permission decides what the UI offers (e.g. managing Kanban buckets).
    project.access = (await this.access.projectPermissions(req.user.userId, [project])).get(project.id);
    // Whether there is a share of their own to give up (access through a team or a project above stays).
    if (!req.user.viaApiToken && project.ownerId !== req.user.userId) {
      project.canLeave = await this.access.hasOwnGrant(req.user.userId, project.id);
    }
    // Deleting and moving a project are for its owner (or an owner above it), not for a Manager grant.
    project.canRemove = await this.access.ownsProjectTree(req.user.userId, project.id);
    // An archived project (or one inside an archived project) is read-only until that one is restored.
    project.archivedRoot = await this.access.archivedRoot(project.id);
    project.descriptionBy = await this.revisions.descriptionBy(project);
    return (await this.withTokenScope(await this.withOwners([project], req.user.userId), req.user.userId))[0];
  }

  @Post()
  @TokenNeeds('add')
  async create(@Body() body: ProjectCreateDto, @Request() req: AuthRequest): Promise<Node> {
    // sanitize() strips id/ownerId/etc. so a client cannot overwrite someone else's node.
    const { teamId, teamPermission, ...rest } = body;
    const data = normalizeParentRefs(this.access.sanitize(rest));
    delete data.type;
    await this.access.assertCanUseAsParent(req.user.userId, data.parentId);
    await this.access.assertProjectParent(data.parentId); // a subproject goes under a project, never a task
    // Sharing with a team at creation: checked before anything is created.
    if (teamId !== undefined) {
      // Sharing is a lasting channel (it outlives the token): interactive sessions only.
      if (req.user.viaApiToken) throw new ForbiddenException(INTERACTIVE_ONLY);
      if (await this.appSettings.singleUserMode()) throw new ForbiddenException(NOT_IN_SINGLE_USER_MODE);
      if (!(await this.projectTeams.canUseTeam(req.user.userId, teamId))) throw new ForbiddenException();
      // In someone else's project: the same rules as sharing it (ProjectTeamController.add).
      if (data.parentId != null && !(await this.access.ownsProjectTree(req.user.userId, data.parentId))) {
        await this.access.assertProject(req.user.userId, data.parentId, Access.ADMIN);
        if (!(await this.access.teamInProjectTeams(teamId, data.parentId)))
          throw new ForbiddenException(OUTSIDE_TEAM_SHARE);
      }
    }
    const project = await this.projectService.create({ ...data, ownerId: req.user.userId }, req.user.userId);
    if (teamId !== undefined) {
      const permission = teamPermission ?? Permission.WRITE;
      await this.projectTeams.add(project.id, teamId, permission);
      const grant = await this.projectTeams.findOne(project.id, teamId);
      await auditShareChange(this.events, this.projectService, {
        projectId: project.id,
        actorId: req.user.userId,
        target: { type: 'team', id: teamId, name: grant?.team?.name ?? null },
        from: null,
        to: permission,
      });
    }
    return project;
  }

  @Put(':id')
  @NeedsApproval('move')
  async update(@Param('id') id: number, @Body() body: ProjectUpdateDto, @Request() req: AuthRequest): Promise<Node> {
    const project = await this.projectService.findById(id);
    if (!project) throw new NotFoundException();
    // Same rules as PUT /nodes/:id: a Manager may edit; moving needs ownership (assertCanReparent).
    await this.access.assertCanModify(req.user.userId, project);
    // Prevent mass-assignment of ownership/identity fields
    const safeBody = normalizeParentRefs(this.access.sanitize(body));
    delete safeBody.type;
    if (safeBody.parentId !== undefined && safeBody.parentId !== project.parentId) {
      await this.access.assertCanReparent(
        req.user.userId,
        [project.id],
        safeBody.parentId === null ? null : Number(safeBody.parentId),
      );
    }
    const updated = await this.projectService.update(id, safeBody, req.user.userId, body.descriptionWas);
    if (!updated) throw new NotFoundException();
    return updated;
  }

  @Put(':id/duplicate')
  @TokenNeeds('add')
  async duplicate(@Param('id') id: number, @Request() req: AuthRequest): Promise<Node> {
    await this.access.assertProject(req.user.userId, Number(id), Access.READ);
    await this.access.assertCanCopy(req.user.userId, Number(id));
    const source = await this.projectService.findById(id);
    if (!source) throw new NotFoundException();
    // The copy lands under the same parent, so the caller must be allowed to put things there.
    await this.access.assertCanUseAsParent(req.user.userId, source.parentId);
    const project = await this.projectService.duplicate(id, req.user.userId);
    if (!project) throw new NotFoundException();
    return project;
  }

  @Delete(':id')
  @NeedsApproval('delete')
  async remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    const project = await this.projectService.findById(id);
    if (!project) throw new NotFoundException();
    await this.access.assertCanModify(req.user.userId, project);
    await this.access.assertCanRemove(req.user.userId, project);
    return this.projectService.remove(id, req.user.userId);
  }

  @Patch(':id/archive')
  @TokenNeeds('archive')
  async archive(@Param('id') id: number, @Request() req: AuthRequest): Promise<Node> {
    const project = await this.projectService.findById(id);
    if (!project) throw new NotFoundException();
    await this.access.assertCanArchive(req.user.userId, project);
    const updated = await this.projectService.archive(id, req.user.userId);
    if (!updated) throw new NotFoundException();
    return updated;
  }

  @Patch(':id/unarchive')
  @TokenNeeds('archive')
  async unarchive(@Param('id') id: number, @Request() req: AuthRequest): Promise<Node> {
    const project = await this.projectService.findById(id);
    if (!project) throw new NotFoundException();
    await this.access.assertCanUnarchive(req.user.userId, project);
    const updated = await this.projectService.unarchive(id, req.user.userId);
    if (!updated) throw new NotFoundException();
    return updated;
  }
}
