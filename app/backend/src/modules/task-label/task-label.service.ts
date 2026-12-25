import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DomainEvents } from '../../common/domain-events';
import type { Label } from '../label/label.entity';
import { LabelService, canUseLabel } from '../label/label.service';
import { TaskLabel } from './task-label.entity';

/** What the history entry needs to know about the task. */
type LabelledTask = { id: number; title?: string; createdBy?: number };

@Injectable()
export class TaskLabelService {
  constructor(
    @InjectRepository(TaskLabel)
    private readonly repo: Repository<TaskLabel>,
    private readonly labels: LabelService,
    private readonly events: DomainEvents,
  ) {}

  async findByTask(taskId: number): Promise<TaskLabel[]> {
    return this.repo.find({ where: { node: { id: taskId } }, relations: { label: true, node: true } });
  }

  /**
   * The label, if `userId` may put it on a task: one of their own (no probing other users' labels) or a built-in.
   * Anything else is 404. Whether they may change the task is the caller's check.
   */
  async usable(labelId: number, userId: number): Promise<Label> {
    const label = await this.labels.findById(labelId);
    if (!label || !canUseLabel(label, userId)) throw new NotFoundException();
    return label;
  }

  /** Put a label (from `usable`) on a task and record it. */
  async attach(task: LabelledTask, label: Label, actorId: number): Promise<TaskLabel> {
    const added = await this.repo.save(this.repo.create({ node: { id: task.id }, label: { id: label.id } }));
    this.audit(task, actorId, null, label);
    return added;
  }

  async detach(task: LabelledTask, labelId: number, actorId: number): Promise<void> {
    const label = await this.labels.findById(labelId);
    const gone = await this.repo.delete({ node: { id: task.id }, label: { id: labelId } });
    // Only a label that was on the task: the entry names it, and any id can be in the path.
    if (gone.affected) this.audit(task, actorId, label, null);
  }

  private audit(task: LabelledTask, actorId: number, from: Label | null, to: Label | null): void {
    this.events.emit({
      name: 'task.label_changed',
      data: { taskId: task.id },
      nodeId: task.id,
      owner: task.createdBy ?? null,
      actorId,
      title: task.title ?? null,
      // Titles for readers of the raw log, keys so the activity feed can show built-ins in the viewer's language.
      changes: {
        label: {
          from: from?.title ?? null,
          to: to?.title ?? null,
          fromKey: from?.builtinKey ?? null,
          toKey: to?.builtinKey ?? null,
        },
      },
      // For undo: the label itself, as its title may change or repeat.
      undo: { labelId: (to ?? from)?.id ?? null, added: to !== null },
      auditOnly: true,
    });
  }
}
