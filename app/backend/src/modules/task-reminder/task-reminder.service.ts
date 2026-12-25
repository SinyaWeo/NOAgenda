import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThanOrEqual, Repository } from 'typeorm';
import { TaskReminder } from './task-reminder.entity';
import { NodeStatus } from '../node/node.entity';
import { archivedRootsOf, subtreeIds } from '../node/node-sql';
import { isStopping, track } from '../../common/background';
import { DomainEvents, type DomainEvent } from '../../common/domain-events';
import { marks, sqlRunner } from '../../common/sql';
import { NotificationService } from '../notification/notification.service';
import { TaskAssigneeService } from '../task-assignee/task-assignee.service';

const CHECK_INTERVAL_MS = 30 * 1000;
const BATCH = 100;
/** A reminder missed longer ago than this is no longer worth sending when its task comes back. */
const MISSED_DAYS = 7;

@Injectable()
export class TaskReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskReminderService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @InjectRepository(TaskReminder)
    private readonly repo: Repository<TaskReminder>,
    private readonly notifications: NotificationService,
    private readonly assignees: TaskAssigneeService,
    private readonly events: DomainEvents,
  ) {}

  onModuleInit() {
    this.events.on((e) => this.cameBack(e));
    const tick = () =>
      track(this.sendDue()).catch((e) => this.logger.warn(`Reminder check failed: ${(e as Error).message}`));
    void tick();
    this.timer = setInterval(tick, CHECK_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async findByTask(taskId: number): Promise<TaskReminder[]> {
    return this.repo.find({
      where: { node: { id: taskId } },
      relations: { node: true },
      order: { reminderDate: 'ASC' },
    });
  }

  async create(
    taskId: number,
    reminderDate: Date,
    createdBy?: number,
    relative?: { daysBefore: number; atTime: string },
  ): Promise<TaskReminder> {
    const reminder = this.repo.create({
      node: { id: taskId },
      reminderDate,
      createdBy: createdBy ?? null,
      daysBefore: relative?.daysBefore ?? null,
      atTime: relative?.atTime ?? null,
    });
    return this.repo.save(reminder);
  }

  findOne(taskId: number, id: number): Promise<TaskReminder | null> {
    return this.repo.findOne({ where: { id, node: { id: taskId } } });
  }

  /** Scoped to the task so a reminder id from another task can't be deleted. */
  async remove(taskId: number, id: number): Promise<void> {
    await this.repo.delete({ id, node: { id: taskId } });
  }

  /** A task or project restored from the trash or unarchived: send what came due meanwhile. */
  private async cameBack(e: DomainEvent): Promise<void> {
    const unarchived = (e.changes?.isArchived as { to?: unknown } | undefined)?.to === false;
    if (unarchived || e.name === 'task.restored' || e.name === 'project.restored') await this.rearm(e.nodeId);
  }

  /** Let the reminders missed in the last days at and below this node go out with the next check. */
  async rearm(nodeId: number): Promise<void> {
    const q = sqlRunner(this.repo.manager);
    const ids = await subtreeIds(q, [nodeId], 'live');
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      await q(
        `UPDATE task_reminders SET sentAt = NULL, missed = 0
          WHERE missed = 1 AND reminderDate > ? AND nodeId IN (${marks(part.length)})`,
        [new Date(Date.now() - MISSED_DAYS * 24 * 60 * 60 * 1000), ...part],
      );
    }
  }

  /**
   * Notify for every reminder that is due. Each one is claimed with a conditional update first,
   * so it fires exactly once even with several server instances or overlapping runs.
   * Returns how many notifications were sent.
   */
  async sendDue(now: Date = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      let sent = 0;
      // Many share a popular time such as 09:00: go on until none is left.
      for (;;) {
        const batch = await this.sendBatch(now);
        sent += batch.sent;
        if (!batch.more || isStopping()) return sent;
      }
    } finally {
      this.running = false;
    }
  }

  private async sendBatch(now: Date): Promise<{ sent: number; more: boolean }> {
    const due = await this.repo.find({
      where: { sentAt: IsNull(), reminderDate: LessThanOrEqual(now) },
      relations: { node: true }, // null while the task is in the trash
      order: { reminderDate: 'ASC', id: 'ASC' },
      take: BATCH,
    });
    let sent = 0;
    for (const reminder of due) {
      const task = reminder.node as TaskReminder['node'] | null;
      const missed =
        !task || task.isArchived || (await archivedRootsOf(sqlRunner(this.repo.manager), [task.id])).has(task.id);
      const claimed = await this.repo.update({ id: reminder.id, sentAt: IsNull() }, { sentAt: new Date(), missed });
      if (claimed.affected !== 1) continue; // another run took it
      // No point reminding about finished work.
      if (missed || task.status === NodeStatus.DONE) continue;
      const recipients =
        reminder.createdBy != null
          ? [reminder.createdBy]
          : [task.createdBy, ...(await this.assignees.findByTask(task.id)).map((a) => a.user?.id)];
      const stored = await this.notifications.notify({
        type: 'task_reminder',
        recipients,
        actorId: null,
        nodeId: task.id,
        kind: 'task',
        title: task.title ?? '',
      });
      if (!stored) {
        // Nobody was told: leave it, and the rest, for the next check.
        await this.repo.update(reminder.id, { sentAt: null });
        return { sent, more: false };
      }
      sent++;
    }
    return { sent, more: due.length === BATCH };
  }
}
