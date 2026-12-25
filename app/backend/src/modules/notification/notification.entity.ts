import { Entity, Column, ManyToOne, ForeignKey, Index } from 'typeorm';
import { User } from '../user/user.entity';
import { Node } from '../node/node.entity';
import { BaseEntity } from '@common/base.entity';

/** What happened. The UI turns a known type into a localized sentence; `message` is the English fallback. */
export type NotificationType =
  | 'task_assigned'
  | 'task_comment'
  | 'project_added'
  /** Somebody added them to a team (about no task or project). */
  | 'team_added'
  | 'project_transferred'
  | 'project_transferred_away'
  | 'task_reminder'
  /** An API token reached its change limit and was paused (about no task or project). */
  | 'token_paused'
  /** An API token asks for its owner's approval of a risky action (about no task or project). */
  | 'approval_requested'
  /** A webhook of theirs could not deliver for a day and was switched off. */
  | 'webhook_disabled'
  | 'deletion_stopped';

@Entity('notifications')
@Index('IDX_notifications_read_updatedAt', ['read', 'updatedAt'])
export class Notification extends BaseEntity {
  @Column()
  message!: string;

  @Column({ default: false })
  read!: boolean;

  @ManyToOne(() => User, { nullable: false })
  user!: User;

  /** Set for system-generated notifications; null for ones a user created through the API. */
  @Column({ type: 'varchar', length: 40, nullable: true })
  type?: NotificationType | null;

  /** The task or project the notification is about (the UI links to it). Removed together with it. */
  @ForeignKey(() => Node, { name: 'FK_notifications_nodeId', onDelete: 'CASCADE' })
  @Column({ type: 'int', nullable: true })
  nodeId?: number | null;

  /** JSON: { actor, title, kind: 'task' | 'project' | 'team' | 'token' | 'webhook', teamId? }, used to build the localized text. */
  @Column({ type: 'text', nullable: true })
  params?: string | null;
}
