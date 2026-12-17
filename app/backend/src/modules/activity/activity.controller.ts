import type { AuthRequest } from '../../common/auth-user';
import { BadRequestException, Controller, ForbiddenException, Get, Query, Request } from '@nestjs/common';
import { usesLimitedToken } from '../../common/request-context';
import { TOKEN_LIMITED } from '../../common/token-limit';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { Access, NodeAccessService } from '../node/node-access.service';
import { ActivityPage, ActivityService } from './activity.service';
import { ActivityQueryDto } from './dto/activity.dto';

@LimitedTokens('nodes')
@Controller('activity')
export class ActivityController {
  constructor(
    private readonly activity: ActivityService,
    private readonly access: NodeAccessService,
  ) {}

  /** Exactly one of `nodeId` (a task or project you can read), `projectId` (a project you can read) or `scope=mine`. */
  @Get()
  async list(@Query() q: ActivityQueryDto, @Request() req: AuthRequest): Promise<ActivityPage> {
    const chosen = [q.nodeId, q.projectId, q.scope].filter((v) => v !== undefined).length;
    if (chosen !== 1) throw new BadRequestException('Give exactly one of nodeId, projectId or scope=mine');
    if (q.nodeId) {
      await this.access.assertRead(req.user.userId, q.nodeId);
      return this.forToken(await this.activity.forNode(q.nodeId, q.before, q.limit));
    }
    if (q.projectId) {
      await this.access.assertProject(req.user.userId, q.projectId, Access.READ);
      return this.forToken(await this.activity.forProject(q.projectId, q.before, q.limit));
    }
    if (usesLimitedToken()) throw new ForbiddenException(TOKEN_LIMITED);
    return this.activity.mine(req.user.userId, q.before, q.limit);
  }

  /** Entries about links to other items and about sharing name things outside a limited API token's projects. */
  private forToken(page: ActivityPage): ActivityPage {
    if (!usesLimitedToken()) return page;
    const items = page.items.map((e) =>
      /\.(relation_changed|share_changed)$/.test(e.action) ? { ...e, changes: null } : e,
    );
    return { ...page, items };
  }
}
