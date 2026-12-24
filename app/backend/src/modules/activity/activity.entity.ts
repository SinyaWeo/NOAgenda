import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from '@common/base.entity';

/**
 * One line of the audit trail. There are deliberately no foreign keys: an entry must outlive the
 * task, project or user it is about, so it keeps its own snapshot of their names.
 */
@Entity('activities')
@Index('IDX_activities_node', ['nodeId', 'id'])
@Index('IDX_activities_project', ['projectId', 'id'])
@Index('IDX_activities_fromProject', ['fromProjectId', 'id'])
@Index('IDX_activities_owner', ['ownerId', 'id'])
@Index('IDX_activities_actor', ['actorId', 'id'])
@Index('IDX_activities_action', ['action'])
@Index('IDX_activities_createdAt', ['createdAt'])
@Index('IDX_activities_apiToken', ['apiTokenId', 'createdAt'])
export class Activity extends BaseEntity {
  @Column({ type: 'int' })
  nodeId!: number;

  /** The project the node belonged to, or null for a personal task. */
  @Column({ type: 'int', nullable: true })
  projectId!: number | null;

  /** The project a move took the task out of: the entry shows in that project's history too. */
  @Column({ type: 'int', nullable: true })
  fromProjectId!: number | null;

  @Column({ type: 'int', nullable: true })
  actorId!: number | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  actorName!: string | null;

  /** The API token the actor's agent or script used, by the name they gave it; null: the actor did it in the app. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  apiTokenName!: string | null;

  /** That token's id (names repeat): the change limit counts by it, and undo finds the token's changes. */
  @Column({ type: 'int', nullable: true })
  apiTokenId!: number | null;

  /** The project's owner (or a personal task's creator): who may still read the entry once the project is gone. */
  @Column({ type: 'int', nullable: true })
  ownerId!: number | null;

  @Column({ type: 'varchar', length: 20 })
  nodeType!: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  nodeTitle!: string | null;

  /** 'task.updated', 'project.deleted', 'comment.created', ... */
  @Column({ type: 'varchar', length: 50 })
  action!: string;

  @Column({ type: 'json', nullable: true })
  changes!: Record<string, unknown> | null;

  /** What undoing it takes (ids, full old texts), for TokenUndoService. Internal: never returned by the API. */
  @Column({ type: 'json', nullable: true })
  undoData!: Record<string, unknown> | null;
}
