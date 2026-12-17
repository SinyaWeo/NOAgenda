import { Column, Entity, ForeignKey, Index } from 'typeorm';
import { BaseEntity } from '@common/base.entity';
import type { TokenScope } from '../../common/token-scope';
import { Node } from '../node/node.entity';
import { ApiToken } from './api-token.entity';

/** One project a limited API token may reach, with what it may do there and in the projects below. */
@Entity('api_token_projects')
@Index('UQ_api_token_projects_token_project', ['apiTokenId', 'projectId'], { unique: true })
export class ApiTokenProject extends BaseEntity {
  @ForeignKey(() => ApiToken, { name: 'FK_api_token_projects_apiTokenId', onDelete: 'CASCADE' })
  @Column()
  apiTokenId!: number;

  @ForeignKey(() => Node, { name: 'FK_api_token_projects_projectId', onDelete: 'CASCADE' })
  @Index('IDX_api_token_projects_projectId')
  @Column()
  projectId!: number;

  @Column({ type: 'varchar', length: 10, default: 'read' })
  scope!: TokenScope;

  @Column({ default: false })
  comment!: boolean;
}
