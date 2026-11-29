import { Entity, Column, Index, ForeignKey } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { User } from '../user/user.entity';

/**
 * A label is either personal (`createdBy` set, the title is shown as typed) or built-in (`builtinKey` set,
 * `createdBy` null, shared by everyone; clients show the title for the key in the viewer's language and
 * `title` is only the English fallback). Built-ins are kept in sync with `label.builtins.ts` on startup.
 */
@Index(['createdBy', 'title'], { unique: true })
@Index('UQ_labels_builtinKey', ['builtinKey'], { unique: true })
@Entity('labels')
export class Label extends BaseEntity {
  @Column()
  title!: string;

  @Column({ nullable: true })
  color?: string;

  @ForeignKey(() => User, { name: 'FK_labels_createdBy', onDelete: 'CASCADE' })
  @Column({ nullable: true, type: 'int' })
  createdBy?: number;

  @Column({ type: 'varchar', length: 32, nullable: true })
  builtinKey?: string | null;
}
