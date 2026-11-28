import { Entity, Column, ForeignKey, Index } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { User } from '../user/user.entity';
import { TEMPLATE_KINDS, type TemplateKind, type TemplateTree } from './template.types';

/** A user's saved project or task template: a snapshot of a subtree, never a live node. */
@Entity('templates')
export class Template extends BaseEntity {
  @Column()
  name!: string;

  @Column({ nullable: true, type: 'text' })
  description?: string | null;

  @Column({ type: 'enum', enum: TEMPLATE_KINDS })
  kind!: TemplateKind;

  @Column({ type: 'json' })
  data!: TemplateTree;

  @ForeignKey(() => User, { name: 'FK_templates_userId', onDelete: 'CASCADE' })
  @Index('IDX_templates_userId')
  @Column()
  userId!: number;
}
