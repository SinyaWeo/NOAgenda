import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DeepPartial, Repository } from 'typeorm';
import { Comment } from './comment.entity';

@Injectable()
export class CommentService {
  constructor(
    @InjectRepository(Comment)
    private readonly commentRepository: Repository<Comment>,
  ) {}

  async findAll(nodeId?: number): Promise<Comment[]> {
    const where = nodeId ? { node: { id: nodeId } } : {};
    return this.commentRepository.find({
      where,
      relations: { node: true, author: true },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
  }

  /** Everybody who commented on the task. */
  async authorIds(nodeId: number): Promise<number[]> {
    const rows = await this.commentRepository
      .createQueryBuilder('c')
      .select('DISTINCT c.authorId', 'authorId')
      .where('c.nodeId = :nodeId AND c.authorId IS NOT NULL', { nodeId })
      .getRawMany<{ authorId: number }>();
    return rows.map((r) => Number(r.authorId));
  }

  async findById(id: number): Promise<Comment | null> {
    return this.commentRepository.findOne({ where: { id }, relations: { node: true, author: true } });
  }

  async create(comment: DeepPartial<Comment>): Promise<Comment> {
    const newComment = this.commentRepository.create(comment);
    return this.commentRepository.save(newComment);
  }

  async update(id: number, data: Partial<Comment>): Promise<Comment | null> {
    await this.commentRepository.update(id, data);
    return this.findById(id);
  }

  async remove(id: number): Promise<void> {
    await this.commentRepository.delete(id);
  }
}
