import { Entity, Column, ManyToOne } from 'typeorm';
import { Node } from '../node/node.entity';
import { User } from '../user/user.entity';
import { BaseEntity } from '@common/base.entity';

@Entity('comments')
export class Comment extends BaseEntity {
  @Column({ type: 'text' })
  content!: string;

  /** When its author last changed the text; null: never (`updatedAt` also moves for other reasons). */
  @Column({ type: 'datetime', nullable: true })
  editedAt?: Date | null;

  @ManyToOne(() => Node, { nullable: false, onDelete: 'CASCADE' })
  node!: Node;

  /** Null: the account is gone and the comment stayed with a project that was handed over. */
  @ManyToOne(() => User, { nullable: true })
  author!: User | null;
}
