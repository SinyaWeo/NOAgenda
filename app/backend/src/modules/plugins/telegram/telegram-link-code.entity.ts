import { Entity, Column, Index, ManyToOne, JoinColumn, CreateDateColumn, PrimaryGeneratedColumn } from 'typeorm';
import { User } from '../../user/user.entity';

/** A one-time code for linking a Telegram chat (`t.me/<bot>?start=<code>`); only its SHA-256 is stored. */
@Entity('telegram_link_codes')
export class TelegramLinkCode {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  userId!: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId', foreignKeyConstraintName: 'FK_telegram_link_codes_userId' })
  user?: User;

  @Index('UQ_telegram_link_codes_codeHash', { unique: true })
  @Column({ type: 'char', length: 64 })
  codeHash!: string;

  @Index('IDX_telegram_link_codes_expiresAt')
  @Column({ type: 'datetime' })
  expiresAt!: Date;

  @CreateDateColumn()
  createdAt!: Date;
}
