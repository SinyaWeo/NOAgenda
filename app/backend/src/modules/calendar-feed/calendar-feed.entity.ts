import { Entity, Column, ForeignKey, Index } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { User } from '../user/user.entity';
import { Node } from '../node/node.entity';

/** A secret URL a calendar app subscribes to: the user's dated tasks, or one project's, as iCalendar. */
@Entity('calendar_feeds')
export class CalendarFeed extends BaseEntity {
  @ForeignKey(() => User, { name: 'FK_calendar_feeds_userId', onDelete: 'CASCADE' })
  @Index('IDX_calendar_feeds_userId')
  @Column()
  userId!: number;

  @Column()
  name!: string;

  /** SHA-256 of the raw token in the URL (the raw value is shown once, at creation). */
  @Column({ unique: true, length: 64 })
  tokenHash!: string;

  /** First characters of the raw token, so users can tell feeds apart. */
  @Column({ length: 16 })
  tokenPrefix!: string;

  /** Only this project and the projects below it; null = every task the user can see. */
  @ForeignKey(() => Node, { name: 'FK_calendar_feeds_projectId', onDelete: 'CASCADE' })
  @Column({ nullable: true, type: 'int' })
  projectId!: number | null;

  @Column({ nullable: true, type: 'datetime' })
  lastUsedAt?: Date | null;

  /** Stopped by a password reset: the address answers 404 until its owner resumes it. */
  @Column({ nullable: true, type: 'datetime' })
  suspendedAt?: Date | null;
}
