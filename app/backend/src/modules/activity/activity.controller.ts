import type { AuthRequest } from '../../common/auth-user';
import { BadRequestException, Controller, ForbiddenException, Get, Query, Request } from '@nestjs/common';
import { usesLimitedToken } from '../../common/request-context';
import { TOKEN_LIMITED } from '../../common/token-limit';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { Access, NodeAccessService } from '../node/node-access.service';
import { ActivityEntry, ActivityPage, ActivityService } from './activity.service';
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
      const page = await this.activity.forNode(q.nodeId, await this.manages(req, q.nodeId), q.before, q.limit);
      return this.readable(req.user.userId, this.forToken(page));
    }
    if (q.projectId) {
      await this.access.assertProject(req.user.userId, q.projectId, Access.READ);
      const page = await this.activity.forProject(q.projectId, await this.manages(req, q.projectId), q.before, q.limit);
      return this.readable(req.user.userId, this.forToken(page));
    }
    if (usesLimitedToken()) throw new ForbiddenException(TOKEN_LIMITED);
    return this.readable(req.user.userId, await this.activity.mine(req.user.userId, q.before, q.limit));
  }

  private async manages(req: AuthRequest, nodeId: number): Promise<boolean> {
    return (await this.access.level(req.user.userId, nodeId)) >= Access.ADMIN;
  }

  /** A link's entry names the item at its other end, and a move the places, only to someone who can read that one, like the relation lists. */
  private async readable(userId: number, page: ActivityPage): Promise<ActivityPage> {
    const known = new Map<number, boolean>();
    const canRead = async (id: number): Promise<boolean> => {
      if (!known.has(id)) known.set(id, (await this.access.level(userId, id, true)) >= Access.READ);
      return known.get(id) === true;
    };
    const end = async (v: unknown): Promise<unknown> => {
      if (typeof v !== 'object' || v === null) return v;
      const { kind, taskId, projectId } = v as { kind?: unknown; taskId?: unknown; projectId?: unknown };
      return (await canRead(Number(taskId ?? projectId))) ? v : { kind, title: null, hidden: true };
    };
    const items: ActivityEntry[] = [];
    for (const e of page.items) {
      const relation = e.changes?.relation as { from?: unknown; to?: unknown } | undefined;
      items.push(
        relation
          ? {
              ...e,
              changes: { ...e.changes, relation: { from: await end(relation.from), to: await end(relation.to) } },
            }
          : e,
      );
    }
    return this.activity.withParents({ ...page, items }, canRead);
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
