import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { CalendarFeed } from './calendar-feed.entity';
import { Node, NodeStatus, NodeType } from '../node/node.entity';
import { Access, NodeAccessService } from '../node/node-access.service';
import { subtreeIds, VISIBLE_UNARCHIVED_SQL } from '../node/node-sql';
import { TaskService } from '../task/task.service';
import { MailService } from '../mail/mail.service';
import { mfaMissingSql } from '../mfa/mfa-policy';
import { randomToken, sha256 } from '../../common/tokens';
import { sqlRunner } from '../../common/sql';
import { dayDiff, safeTimeZone, fromZoned, toZoned } from '../../common/zoned-time';
import { dayOf } from '../../common/whole-day';
import { buildCalendar, type IcalDay, type IcalEvent } from '../../common/ical';

/** Prefix of the raw token in a feed URL (tells it apart from API tokens). */
export const CALENDAR_TOKEN_PREFIX = 'noc_';
export const CALENDAR_TOKEN_PATTERN = /^noc_[a-f0-9]{48}$/;

/** Overdue tasks stay in the feed this long; later ones show up this far ahead. */
const PAST_DAYS = 30;
const FUTURE_DAYS = 366;
/** Future cycles of repeating tasks are listed this far ahead. */
const OCCURRENCE_DAYS = 180;
const MAX_EVENTS = 2000;
const MAX_DESCRIPTION = 2000;
const DAY_MS = 86_400_000;
/** How long a timed task without its own timed start shows in a calendar. */
const TIMED_MS = 30 * 60_000;

export type CalendarFeedInfo = Omit<CalendarFeed, 'tokenHash'> & {
  /** The project it covers, archived or not; null when it covers everything or the user cannot open it (any more). */
  project: { id: number; name: string; archived: boolean } | null;
};

interface FeedOwner {
  feedId: number;
  feedName: string;
  projectId: number | null;
  userId: number;
  timezone: string | null;
  lastUsedAt: Date | null;
}

@Injectable()
export class CalendarFeedService {
  constructor(
    @InjectRepository(CalendarFeed)
    private readonly repo: Repository<CalendarFeed>,
    @InjectRepository(Node)
    private readonly nodes: Repository<Node>,
    private readonly access: NodeAccessService,
    private readonly tasks: TaskService,
    private readonly mail: MailService,
  ) {}

  /** Never returns the stored hash. */
  async findAll(userId: number): Promise<CalendarFeedInfo[]> {
    const rows = await this.repo.find({ where: { userId }, order: { createdAt: 'DESC' } });
    const projects = await this.projectsOf(
      userId,
      rows.flatMap((r) => r.projectId ?? []),
    );
    return rows.map(({ tokenHash: _hash, ...safe }) => ({
      ...safe,
      project: safe.projectId === null ? null : (projects.get(safe.projectId) ?? null),
    }));
  }

  /** Those of the projects the user can open. */
  private async projectsOf(
    userId: number,
    ids: number[],
  ): Promise<Map<number, NonNullable<CalendarFeedInfo['project']>>> {
    if (!ids.length) return new Map();
    const levels = await this.access.levels(userId, ids);
    const open = [...levels].filter(([, level]) => level >= Access.READ).map(([id]) => id);
    const found = await this.nodes.find({
      where: { id: In(open) },
      select: { id: true, name: true, isArchived: true },
    });
    return new Map(found.map((p) => [p.id, { id: p.id, name: p.name ?? '', archived: !!p.isArchived }]));
  }

  /** The raw token is returned once; only its hash is stored. */
  async create(userId: number, name: string, projectId?: number): Promise<CalendarFeedInfo & { rawToken: string }> {
    if (projectId !== undefined) await this.access.assertProject(userId, projectId, Access.READ);
    const rawToken = CALENDAR_TOKEN_PREFIX + randomToken(24);
    const saved = await this.repo.save(
      this.repo.create({
        userId,
        name,
        tokenHash: sha256(rawToken),
        tokenPrefix: rawToken.slice(0, 8),
        projectId: projectId ?? null,
      }),
    );
    const { tokenHash: _hash, ...safe } = saved;
    const project = (await this.projectsOf(userId, projectId === undefined ? [] : [projectId])).get(projectId ?? 0);
    return { ...safe, project: project ?? null, rawToken };
  }

  async remove(id: number, userId: number): Promise<void> {
    const feed = await this.repo.findOneBy({ id, userId });
    if (!feed) throw new NotFoundException();
    await this.repo.delete(id);
  }

  /** After a password reset: stop every feed of the user until they resume it. Returns how many were stopped. */
  async suspendAll(userId: number): Promise<number> {
    const result = await this.repo.update({ userId, suspendedAt: IsNull() }, { suspendedAt: new Date() });
    return result.affected ?? 0;
  }

  /** Let a feed stopped by a password reset work again, at the same address. */
  async resume(id: number, userId: number): Promise<void> {
    const feed = await this.repo.findOneBy({ id, userId });
    if (!feed) throw new NotFoundException();
    await this.repo.update(id, { suspendedAt: null });
  }

  /**
   * The feed as an iCalendar document, or null for an unknown token or an account that may not use it
   * (stopped by a password reset, locked, or required to set up two-factor authentication first). Access is checked on every fetch:
   * a task the owner can no longer see drops out of the feed.
   */
  async render(rawToken: string, now = new Date()): Promise<string | null> {
    if (!CALENDAR_TOKEN_PATTERN.test(rawToken)) return null;
    const owner = await this.owner(rawToken);
    if (!owner) return null;
    if (!owner.lastUsedAt || now.getTime() - new Date(owner.lastUsedAt).getTime() > 60_000) {
      await this.repo.update(owner.feedId, { lastUsedAt: now });
    }
    const timeZone = safeTimeZone(owner.timezone);
    const events = await this.events(owner, timeZone, now);
    return buildCalendar(owner.feedName, events, now);
  }

  private async owner(rawToken: string): Promise<FeedOwner | null> {
    const rows = await sqlRunner(this.repo.manager)<FeedOwner>(
      `SELECT f.id AS feedId, f.name AS feedName, f.projectId AS projectId, f.lastUsedAt AS lastUsedAt,
              u.id AS userId, u.timezone AS timezone
         FROM calendar_feeds f JOIN users u ON u.id = f.userId
        WHERE f.tokenHash = ? AND f.suspendedAt IS NULL AND u.isLocked = 0 AND NOT ${mfaMissingSql('u')}`,
      [sha256(rawToken)],
    );
    return rows[0] ?? null;
  }

  private async events(owner: FeedOwner, timeZone: string, now: Date): Promise<IcalEvent[]> {
    let scope: Set<number> | null = null;
    if (owner.projectId !== null) {
      // A project the owner lost access to (or that is in the trash) gives an empty calendar, not an error,
      // so calendar apps do not keep retrying a broken subscription.
      if ((await this.access.level(owner.userId, owner.projectId)) < Access.READ) return [];
      scope = new Set(await subtreeIds(sqlRunner(this.nodes.manager), [owner.projectId], 'live'));
    }

    const qb = this.nodes
      .createQueryBuilder('node')
      .where('node.type = :type', { type: NodeType.TASK })
      // Archived tasks and everything in an archived project are left out, like in the app's lists.
      .andWhere(VISIBLE_UNARCHIVED_SQL, { uid: owner.userId })
      .andWhere("(node.status IS NULL OR node.status != 'done')")
      .andWhere('node.dueDate IS NOT NULL')
      .andWhere('node.dueDate >= :from AND node.dueDate <= :to', {
        from: new Date(now.getTime() - PAST_DAYS * DAY_MS),
        to: new Date(now.getTime() + FUTURE_DAYS * DAY_MS),
      })
      .orderBy('node.dueDate', 'ASC')
      .take(MAX_EVENTS);
    if (scope) qb.andWhere('node.id IN (:...ids)', { ids: [...scope] });
    const tasks = await qb.getMany();

    const day = (d: Date, hasTime: boolean): IcalDay => {
      const z = dayOf(d, hasTime, timeZone);
      return { year: z.year, month: z.month, day: z.day };
    };
    /** A whole-day event up to `end`, from its start day when there is one that is not later. */
    const span = (start: IcalDay | null, end: IcalDay) => ({
      start: start && dayDiff(start, end) >= 0 ? start : end,
      end,
    });
    const describe = (t: Node) => (t.description ? t.description.slice(0, MAX_DESCRIPTION) : null);

    const out: IcalEvent[] = tasks.map((t) => {
      const due = new Date(t.dueDate as Date);
      const start = t.startDate ? new Date(t.startDate) : null;
      const base = {
        uid: `task-${t.id}@noagenda`,
        summary: t.title ?? '',
        description: describe(t),
        url: this.mail.link(`/tasks/${t.id}`),
        lastModified: t.updatedAt ?? null,
      };
      if (t.dueHasTime) {
        // A timed start before the due time spans to it; otherwise a short event at the due time.
        const from = start && t.startHasTime && start < due ? start : null;
        return { ...base, startAt: from ?? due, endAt: from ? due : new Date(due.getTime() + TIMED_MS) };
      }
      return { ...base, ...span(start && day(start, !!t.startHasTime), day(due, false)) };
    });

    const byId = new Map(tasks.map((t) => [t.id, t]));
    // From the start of today: a whole-day cycle is due all day, not only until its noon.
    const today = fromZoned({ ...toZoned(now, timeZone), hour: 0, minute: 0, second: 0, ms: 0 }, timeZone);
    const cycles = await this.tasks.occurrences(
      owner.userId,
      today,
      new Date(now.getTime() + OCCURRENCE_DAYS * DAY_MS),
    );
    for (const o of cycles) {
      if (out.length >= MAX_EVENTS) break;
      if (scope && !scope.has(o.taskId)) continue;
      if (o.status === NodeStatus.DONE) continue;
      const d = day(o.dueDate, o.dueHasTime);
      const base = {
        uid: `task-${o.taskId}-${d.year}${String(d.month).padStart(2, '0')}${String(d.day).padStart(2, '0')}@noagenda`,
        summary: o.title ?? '',
        description: byId.has(o.taskId) ? describe(byId.get(o.taskId) as Node) : null,
        url: this.mail.link(`/tasks/${o.taskId}`),
      };
      out.push(
        o.dueHasTime
          ? { ...base, startAt: o.dueDate, endAt: new Date(o.dueDate.getTime() + TIMED_MS) }
          : { ...base, ...span(o.startDate && day(o.startDate, o.startHasTime), d) },
      );
    }
    return out;
  }
}
