import { Entity, Column, Index, ForeignKey } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import { Node } from '../node/node.entity';

/** Most items one checklist task may hold. */
export const MAX_CHECKLIST_ITEMS = 200;
export const MAX_CHECKLIST_TITLE = 500;

/** One tick-box line of a checklist task (`nodes.isChecklist`). Not a node: no dates, assignees or access of its own. */
@Entity('checklist_items')
@Index('IDX_checklist_items_node', ['nodeId', 'position'])
export class ChecklistItem extends BaseEntity {
  @ForeignKey(() => Node, { name: 'FK_checklist_items_nodeId', onDelete: 'CASCADE' })
  @Column()
  nodeId!: number;

  @Column({ length: MAX_CHECKLIST_TITLE })
  title!: string;

  @Column({ default: false })
  done!: boolean;

  @Column({ type: 'double', default: 0 })
  position!: number;

  @Column({ type: 'datetime', nullable: true })
  doneAt?: Date | null;
}
