import { Entity, Column, Index, ManyToOne, JoinColumn } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { User } from '../../user/user.entity';

/**
 * The Telegram chat a user's notifications go to. Set only by the bot after it received a valid one-time
 * `/start <code>` from that chat, never typed in by the user, so nobody can point notifications at someone
 * else's chat.
 */
@Entity('telegram_links')
@Index('UQ_telegram_links_userId', ['userId'], { unique: true })
export class TelegramLink extends BaseEntity {
  @Column()
  userId!: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId', foreignKeyConstraintName: 'FK_telegram_links_userId' })
  user?: User;

  /** Telegram chat id (a 64-bit number, kept as text). */
  @Index('IDX_telegram_links_chatId')
  @Column({ length: 32 })
  chatId!: string;

  /** The chat's @username or first name when it was linked, for the user to recognise it. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  label?: string | null;
}
