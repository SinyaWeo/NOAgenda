/**
 * Compatibility shim — delegates to NodeService filtering by type='project'.
 * All existing ProjectController routes continue to work unchanged.
 */
import type { EntityManager } from 'typeorm';
import { Injectable } from '@nestjs/common';
import { type ArchiveScope, NodeService } from '../node/node.service';
import { Node, NodeType } from '../node/node.entity';

// Re-export the shape consumers expect
export type Project = Node;

@Injectable()
export class ProjectService {
  constructor(private readonly nodeService: NodeService) {}

  async findAll(userId: number, archived: ArchiveScope = 'hide'): Promise<Node[]> {
    return this.nodeService.findAll({ userId, type: NodeType.PROJECT, archived });
  }

  /** The ids of what `findAll` lists. */
  async visibleIds(userId: number): Promise<number[]> {
    return (await this.nodeService.findRefs({ userId, type: NodeType.PROJECT })).map((p) => p.id);
  }

  async findById(id: number): Promise<Node | null> {
    return this.nodeService.findById(id);
  }

  /** `fill`: see NodeService.create. */
  async create(
    data: Partial<Node>,
    actorId?: number,
    fill?: (m: EntityManager, node: Node) => Promise<void>,
  ): Promise<Node> {
    return this.nodeService.create({ ...data, type: NodeType.PROJECT }, actorId, fill);
  }

  async update(id: number, data: Partial<Node>, actorId?: number, descriptionWas?: string): Promise<Node | null> {
    return this.nodeService.update(id, data, actorId, undefined, descriptionWas);
  }

  async duplicate(id: number, ownerId: number): Promise<Node | null> {
    return this.nodeService.duplicate(id, ownerId);
  }

  async remove(id: number, actorId?: number): Promise<void> {
    return this.nodeService.remove(id, actorId);
  }

  async archive(id: number, actorId?: number): Promise<Node | null> {
    return this.nodeService.archive(id, actorId);
  }

  async unarchive(id: number, actorId?: number): Promise<Node | null> {
    return this.nodeService.unarchive(id, actorId);
  }

  async getTaskStats(projectIds: number[]): Promise<Record<number, { total: number; done: number }>> {
    return this.nodeService.getTaskStats(projectIds);
  }
}
