import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, Repository } from 'typeorm';
import { sqlRunner } from '../../common/sql';
import { inTransaction } from '../../common/transaction';
import { Node, NodeStatus, NodeType } from '../node/node.entity';
import { User } from '../user/user.entity';
import { Access, NodeAccessService } from '../node/node-access.service';
import { NodeService } from '../node/node.service';
import { NodeRevisionService, RevisionPage } from '../node-revision/node-revision.service';
import { lockLive, markTrashed, type TrashCursor, VISIBLE_IDEA_SQL } from '../node/node-sql';
import { TRASH_PAGE, trashRetentionDays } from '../node/node-trash.service';
import { MAX_PAGE_SIZE } from '../node/dto/node.dto';
import { TaskService } from '../task/task.service';
import { DocumentService } from '../document/document.service';
import { ProjectService } from '../project/project.service';
import { TaskAssignee } from '../task-assignee/task-assignee.entity';
import { IdeaCreateDto, IdeaTarget, IdeaUpdateDto } from './dto/idea.dto';

/** Longest task title or project name (the first line of the idea becomes it, the rest the description). */
const MAX_TITLE = 255;

export interface IdeaTrashEntry {
  id: number;
  text: string;
  deletedAt: Date;
  /** When it will be deleted for good. */
  purgeAt: Date;
}

export interface IdeaView {
  id: number;
  text: string;
  createdAt: Date;
  isMine: boolean;
  owner: { id: number; username: string; name: string | null } | null;
  /** The project it belongs to; omitted when the viewer cannot read that project. */
  project: { id: number; name: string } | null;
  /** Teams it is shared with (only reported to its creator). */
  sharedTeamIds: number[];
  /** Ticked off by its creator. */
  done: boolean;
  /** In the creator's Inbox (always false for anyone else). */
  inbox: boolean;
}

interface IdeaRow {
  id: number;
  text: string | null;
  createdAt: Date;
  createdBy: number | null;
  parentId: number | null;
  status: NodeStatus | null;
  inbox: number | boolean;
  username: string | null;
  name: string | null;
}

/**
 * Ideas are private notes. Visible to their creator, and read-only to the members of the
 * teams the creator shared them with. Nothing else grants access: not a project role, not
 * the project the idea hangs under (NodeAccessService.level() is NONE for ideas on purpose).
 */
@Injectable()
export class IdeaService {
  constructor(
    @InjectRepository(Node)
    private readonly nodes: Repository<Node>,
    private readonly access: NodeAccessService,
    private readonly nodeService: NodeService,
    private readonly revisions: NodeRevisionService,
    private readonly tasks: TaskService,
    private readonly projects: ProjectService,
    private readonly documents: DocumentService,
  ) {}

  /**
   * Own ideas plus ideas shared with one of the viewer's teams: open ones newest first, then done ones.
   * `inbox`: only the viewer's own open ideas in their Inbox.
   */
  async list(
    userId: number,
    opts: { id?: number; projectId?: number; inbox?: boolean; page?: number; limit?: number } = {},
  ): Promise<IdeaView[]> {
    const limit = opts.limit ?? MAX_PAGE_SIZE;
    const qb = this.nodes
      .createQueryBuilder('n')
      .leftJoin(User, 'u', 'u.id = n.createdBy')
      .select('n.id', 'id')
      .addSelect('n.description', 'text')
      .addSelect('n.createdAt', 'createdAt')
      .addSelect('n.createdBy', 'createdBy')
      .addSelect('n.parentId', 'parentId')
      .addSelect('n.status', 'status')
      .addSelect('n.inbox', 'inbox')
      .addSelect('u.username', 'username')
      .addSelect('u.name', 'name')
      .where('n.type = :type', { type: NodeType.IDEA })
      .andWhere(VISIBLE_IDEA_SQL, { userId });
    if (opts.id !== undefined) qb.andWhere('n.id = :id', { id: opts.id });
    if (opts.projectId !== undefined) qb.andWhere('n.parentId = :projectId', { projectId: opts.projectId });
    if (opts.inbox) {
      qb.andWhere("n.inbox = true AND n.createdBy = :userId AND (n.status IS NULL OR n.status <> 'done')", { userId });
    }
    const rows: IdeaRow[] = await qb
      .orderBy('n.createdAt', 'DESC')
      .addOrderBy('n.id', 'DESC')
      .limit(limit)
      .offset(((opts.page ?? 1) - 1) * limit)
      .getRawMany();
    if (!rows.length) return [];
    // Done ideas after the open ones (the sort is stable, so each group stays newest first).
    rows.sort((a, b) => Number(a.status === NodeStatus.DONE) - Number(b.status === NodeStatus.DONE));

    const mineIds = rows.filter((r) => r.createdBy === userId).map((r) => r.id);
    const shared = new Map<number, number[]>();
    if (mineIds.length) {
      const t: { ideaId: number; teamId: number }[] = await this.nodes.manager.query(
        `SELECT ideaId, teamId FROM idea_teams WHERE ideaId IN (${mineIds.map(() => '?').join(',')})`,
        mineIds,
      );
      for (const r of t) shared.set(r.ideaId, [...(shared.get(r.ideaId) ?? []), r.teamId]);
    }

    // A project is only named to viewers who may read it.
    const projects = new Map<number, { id: number; name: string } | null>();
    for (const pid of new Set(rows.map((r) => r.parentId).filter((p): p is number => p != null))) {
      const p =
        (await this.access.level(userId, pid)) >= Access.READ
          ? await this.nodes.findOne({ where: { id: pid, type: NodeType.PROJECT }, select: { id: true, name: true } })
          : null;
      projects.set(pid, p ? { id: p.id, name: p.name ?? '' } : null);
    }

    return rows.map((r) => ({
      id: r.id,
      text: r.text ?? '',
      createdAt: r.createdAt,
      isMine: r.createdBy === userId,
      owner: r.createdBy != null ? { id: r.createdBy, username: r.username ?? '', name: r.name } : null,
      project: r.parentId != null ? (projects.get(r.parentId) ?? null) : null,
      sharedTeamIds: shared.get(r.id) ?? [],
      done: r.status === NodeStatus.DONE,
      inbox: r.createdBy === userId && !!Number(r.inbox),
    }));
  }

  async create(userId: number, dto: IdeaCreateDto): Promise<IdeaView> {
    if (dto.projectId != null) await this.access.assertProject(userId, dto.projectId, Access.READ);
    const saved = await this.nodeService.create(
      {
        type: NodeType.IDEA,
        description: dto.text,
        createdBy: userId,
        parentId: dto.projectId ?? null,
        inbox: dto.inbox === true && dto.projectId == null,
      },
      userId,
    );
    return this.one(userId, saved.id);
  }

  async update(userId: number, id: number, dto: IdeaUpdateDto): Promise<IdeaView> {
    await this.assertOwn(userId, id);
    const change: Partial<Node> = {};
    if (dto.text !== undefined) change.description = dto.text;
    if (dto.projectId !== undefined) {
      if (dto.projectId !== null) await this.access.assertProject(userId, dto.projectId, Access.READ);
      change.parentId = dto.projectId;
    }
    // Ticking it off or moving it into a project also sorts it out of the Inbox (NodeService.update).
    if (dto.done !== undefined) change.status = dto.done ? NodeStatus.DONE : (null as unknown as NodeStatus);
    if (Object.keys(change).length) await this.nodeService.update(id, change, userId);
    if (dto.inbox !== undefined) {
      const idea = await this.nodes.findOne({ where: { id }, select: { id: true, parentId: true } });
      await this.nodeService.setInbox(id, dto.inbox && idea?.parentId == null);
    }
    return this.one(userId, id);
  }

  /**
   * Turn one of your ideas into a task (in the idea's project, which needs write access there, otherwise
   * personal) or a new project of your own. The first line becomes the title (or name) and the whole
   * text always goes into the description; its documents come along. An idea in the Inbox gives a task that is in the Inbox. The idea goes to
   * the trash in the same transaction, so asking twice at once converts it once (the second gets 404).
   */
  async convert(userId: number, id: number, to: IdeaTarget): Promise<{ type: IdeaTarget; id: number }> {
    await this.assertOwn(userId, id);
    const idea = await this.nodes.findOneOrFail({ where: { id } });
    const text = (idea.description ?? '').trim();
    const firstLine = text.split('\n', 1)[0].trim().slice(0, MAX_TITLE) || '…';
    const description = text;
    const takeIdea = async (m: EntityManager, node: Node) => {
      const q = sqlRunner(m);
      if (!(await lockLive(q, [id])).length) throw new NotFoundException();
      // Copied, not moved: an idea brought back from the trash still has its own.
      await this.documents.copyAll(m, id, node.id, userId);
      await markTrashed(q, [id], new Date(), userId);
    };
    let created: number;
    if (to === 'project') {
      await this.access.assertCanUseAsParent(userId, null, NodeType.PROJECT);
      created = (await this.projects.create({ name: firstLine, description, ownerId: userId }, userId, takeIdea)).id;
    } else {
      const parentId = idea.parentId ?? null;
      await this.access.assertCanUseAsParent(userId, parentId, NodeType.TASK);
      const task = await this.tasks.create(
        { title: firstLine, description, parentId, createdBy: userId, inbox: idea.inbox && parentId == null },
        userId,
        async (m, node) => {
          await takeIdea(m, node);
          // Same as TaskController.create: every task is assigned, by default to its creator.
          await m.getRepository(TaskAssignee).insert({ node: { id: node.id }, user: { id: userId } });
        },
      );
      created = task.id;
    }
    this.nodeService.announceTrashed(idea, userId);
    return { type: to, id: created };
  }

  /** Move the idea to the trash (it is deleted for good after the trash retention period). */
  async remove(userId: number, id: number): Promise<void> {
    await this.assertOwn(userId, id);
    await this.nodeService.remove(id, userId);
  }

  /** The creator's deleted ideas, newest first: one page, after `after`. */
  async listTrashed(userId: number, after?: TrashCursor): Promise<IdeaTrashEntry[]> {
    const qb = this.nodes
      .createQueryBuilder('n')
      .withDeleted()
      .where('n.type = :type', { type: NodeType.IDEA })
      .andWhere('n.createdBy = :userId', { userId })
      .andWhere('n.deletedAt IS NOT NULL')
      .orderBy('n.deletedAt', 'DESC')
      .addOrderBy('n.id', 'DESC')
      .limit(TRASH_PAGE);
    if (after)
      qb.andWhere('(n.deletedAt < :at OR (n.deletedAt = :at AND n.id < :last))', {
        at: after.deletedAt,
        last: after.id,
      });
    const rows = await qb.getMany();
    const retention = trashRetentionDays() * 24 * 60 * 60 * 1000;
    return rows.map((n) => ({
      id: n.id,
      text: n.description ?? '',
      deletedAt: n.deletedAt!,
      purgeAt: new Date(n.deletedAt!.getTime() + retention),
    }));
  }

  /** Bring a deleted idea back. If its project is gone meanwhile it comes back without one. */
  async restore(userId: number, id: number): Promise<IdeaView> {
    const idea = await this.ownTrashed(userId, id);
    if (idea.parentId != null && !(await this.nodes.exists({ where: { id: idea.parentId } }))) {
      await this.nodes.update(id, { parentId: null });
    }
    await this.nodeService.restore(id, userId);
    return this.one(userId, id);
  }

  /** Delete a trashed idea for good. */
  async purge(userId: number, id: number): Promise<void> {
    await this.ownTrashed(userId, id);
    await this.nodeService.purge(id);
  }

  /** Saved texts of one of your ideas, newest first. */
  async history(userId: number, id: number, before?: number, limit?: number): Promise<RevisionPage> {
    await this.assertOwn(userId, id);
    return this.revisions.list(id, before, limit);
  }

  /** Put an earlier text back (recorded as a new revision). */
  async restoreRevision(userId: number, id: number, revisionId: number): Promise<IdeaView> {
    await this.assertOwn(userId, id);
    const revision = await this.revisions.findById(revisionId);
    if (!revision || revision.nodeId !== id) throw new NotFoundException();
    await this.nodeService.update(id, { description: revision.description ?? '' }, userId);
    return this.one(userId, id);
  }

  /** Replace the set of teams the idea is shared with. The creator can only pick teams they are a member of. */
  async setTeams(userId: number, id: number, teamIds: number[]): Promise<IdeaView> {
    await this.assertOwn(userId, id);
    const wanted = [...new Set(teamIds)];
    await inTransaction(this.nodes.manager, async (m) => {
      // Locked: leaving a team at the same moment must not leave the idea shared with it (TeamMemberService.remove).
      const mine: { teamId: number }[] = await m.query(
        'SELECT teamId FROM team_members WHERE userId = ? LOCK IN SHARE MODE',
        [userId],
      );
      const allowed = new Set(mine.map((t) => t.teamId));
      if (wanted.some((t) => !allowed.has(t))) throw new ForbiddenException();
      await m.query('DELETE FROM idea_teams WHERE ideaId = ?', [id]);
      for (const teamId of wanted) {
        await m.query('INSERT INTO idea_teams (ideaId, teamId) VALUES (?, ?)', [id, teamId]);
      }
    });
    return this.one(userId, id);
  }

  /** One idea as the caller sees it (404 when they cannot). */
  get(userId: number, id: number): Promise<IdeaView> {
    return this.one(userId, id);
  }

  /** 404 for an idea the user cannot see; says whether it is their own. */
  async assertVisible(userId: number, id: number): Promise<boolean> {
    return (await this.one(userId, id)).isMine;
  }

  private async one(userId: number, id: number): Promise<IdeaView> {
    const [idea] = await this.list(userId, { id });
    if (!idea) throw new NotFoundException();
    return idea;
  }

  private async ownTrashed(userId: number, id: number): Promise<Node> {
    const idea = await this.nodeService.findTrashed(Number(id));
    if (!idea || idea.type !== NodeType.IDEA || idea.createdBy !== userId) throw new NotFoundException();
    return idea;
  }

  /** The caller must be the creator. Ideas they cannot see at all are 404, ones shared with them 403. */
  async assertOwn(userId: number, id: number): Promise<void> {
    const idea = await this.nodes.findOne({
      where: { id: Number(id), type: NodeType.IDEA },
      select: { id: true, createdBy: true },
    });
    if (!idea) throw new NotFoundException();
    if (idea.createdBy === userId) return;
    const [visible] = await this.list(userId, { id: idea.id });
    throw visible ? new ForbiddenException() : new NotFoundException();
  }
}
