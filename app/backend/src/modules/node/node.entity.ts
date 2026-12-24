import { Entity, Column, DeleteDateColumn, ManyToOne, OneToMany, JoinColumn, Index, ForeignKey } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { User } from '../user/user.entity';
import { KanbanBucket } from '../kanban-bucket/kanban-bucket.entity';

export enum NodeType {
  PROJECT = 'project',
  TASK = 'task',
  /** A private note: only handled by the idea module, never by the generic node/project/task paths. */
  IDEA = 'idea',
}

export enum NodeStatus {
  OPEN = 'open',
  IN_PROGRESS = 'in_progress',
  DONE = 'done',
}

export enum RepeatMode {
  DEFAULT = 'default',
  MONTHLY = 'monthly',
  FROM_CURRENT_DATE = 'from_current_date',
  /** Every N weeks on the weekdays in `repeatWeekdays` (the due date's weekday when none are given). */
  WEEKLY = 'weekly',
  /** Every N months on the same weekday position as the due date ("second Tuesday", "last Friday"). */
  MONTHLY_WEEKDAY = 'monthly_weekday',
  /** Every N months on the last day of the month. */
  MONTH_END = 'month_end',
}

@Entity('nodes')
@Index('IDX_nodes_inbox_createdBy', ['inbox', 'createdBy'])
@Index('IDX_nodes_isArchived', ['isArchived'])
export class Node extends BaseEntity {
  /** Set while the node is in the trash (it is then hidden from every normal query); see NodeService.remove. */
  @Index('IDX_nodes_deletedAt')
  @DeleteDateColumn({ type: 'datetime', precision: 6 })
  deletedAt?: Date | null;

  /** Who moved it to the trash. */
  @Column({ nullable: true, type: 'int' })
  deletedBy?: number | null;

  @Column({ type: 'enum', enum: NodeType })
  type!: NodeType;

  // Project fields
  @Column({ nullable: true })
  name?: string;

  @Column({ default: false })
  isArchived!: boolean;

  @ForeignKey(() => User, { name: 'FK_nodes_ownerId', onDelete: 'SET NULL' })
  @Index('IDX_nodes_ownerId')
  @Column({ nullable: true, type: 'int' })
  ownerId?: number;

  // Task fields
  @Column({ nullable: true })
  title?: string;

  @Column({ nullable: true, type: 'text' })
  description?: string;

  /** Not stored: `description` is only its beginning, as lists give it (NodeService.listed). Never save such a node. */
  descriptionShortened?: boolean;

  @Column({ type: 'enum', enum: NodeStatus, nullable: true })
  status?: NodeStatus;

  @Column({ nullable: true, type: 'datetime' })
  dueDate?: Date;

  /**
   * Whether `dueDate` carries a time of day. Without one it is a whole day, the same one in every time zone (stored as
   * its noon UTC, see `common/whole-day.ts`), and due until that day ends.
   */
  @Column({ default: false })
  dueHasTime!: boolean;

  @Column({ nullable: true, type: 'int' })
  priority?: number;

  @Column({ nullable: true, type: 'double' })
  position?: number;

  @Column({ type: 'enum', enum: RepeatMode, nullable: true })
  repeatMode?: RepeatMode;

  @Column({ nullable: true, type: 'int' })
  repeatAfter?: number;

  /** WEEKLY: comma-separated ISO weekdays (1 = Monday ... 7 = Sunday), e.g. "1,3,5". */
  @Column({ type: 'varchar', length: 13, nullable: true })
  repeatWeekdays?: string | null;

  /** The series ends with the last occurrence due on this day (inclusive; a whole day). */
  @Column({ nullable: true, type: 'datetime' })
  repeatUntil?: Date | null;

  /** Occurrences left, this one included; the series ends when completing the last. Null = no limit. */
  @Column({ nullable: true, type: 'int' })
  repeatCount?: number | null;

  /**
   * The time zone the series is counted in: that of whoever set the date or made the task repeat, not of whoever
   * completes it. Null: not known yet (the completing user's is used, and stored). Kept by `seriesFields`.
   */
  @Column({ type: 'varchar', length: 64, nullable: true })
  repeatZone?: string | null;

  /**
   * The wall clock the series started from ("2027-01-31T09:00"), written when a cycle is completed: February's 28th
   * alone does not say that the task belongs to the 31st. See `anchorOf` in node-recurrence.ts.
   */
  @Column({ type: 'varchar', length: 16, nullable: true })
  repeatAnchor?: string | null;

  /** Whether a new cycle unticks the done subtasks (at any depth). Off for subtasks that are one-off steps. */
  @Column({ default: true })
  repeatResetSubtasks!: boolean;

  /** A task whose body is a list of tick-box items (`checklist_items`) instead of the description. Tasks only. */
  @Column({ default: false })
  isChecklist!: boolean;

  @Column({ nullable: true, type: 'datetime' })
  startDate?: Date;

  /** Whether `startDate` carries a time of day (see `dueHasTime`). */
  @Column({ default: false })
  startHasTime!: boolean;

  @Column({ nullable: true, type: 'int', default: 0 })
  percentDone?: number;

  /**
   * In the creator's Inbox: a task or idea captured without a project and not sorted yet. Cleared when it
   * moves into a project, is completed, or is marked as sorted.
   */
  @Column({ default: false })
  inbox!: boolean;

  @ForeignKey(() => User, { name: 'FK_nodes_createdBy', onDelete: 'SET NULL' })
  @Index('IDX_nodes_createdBy')
  @Column({ nullable: true, type: 'int' })
  createdBy?: number;

  @ForeignKey(() => KanbanBucket, { name: 'FK_nodes_bucketId', onDelete: 'SET NULL' })
  @Column({ nullable: true, type: 'int' })
  bucketId?: number | null;

  // Self-referencing parent-child
  @Column({ nullable: true, type: 'int' })
  parentId?: number | null;

  @ManyToOne(() => Node, (node) => node.children, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'parentId' })
  parent?: Node;

  @OneToMany(() => Node, (node) => node.parent)
  children?: Node[];

  /** Convenience: returns name (projects) or title (tasks) */
  get displayName(): string {
    return this.name ?? this.title ?? '';
  }
}
