import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { TaskAssignee } from './task-assignee.entity';
import { inTransaction } from '../../common/transaction';
import { sqlRunner } from '../../common/sql';
import { lockLive } from '../node/node-sql';
import type { User } from '../user/user.entity';

@Injectable()
export class TaskAssigneeService {
  constructor(
    @InjectRepository(TaskAssignee)
    private readonly repo: Repository<TaskAssignee>,
  ) {}

  async findByTask(taskId: number): Promise<TaskAssignee[]> {
    return this.repo.find({ where: { node: { id: taskId } }, relations: { user: true, node: true } });
  }

  /**
   * A task has a single assignee: assigning replaces whoever was assigned before. The task is locked, so two people
   * assigning at once do not leave two. `added` is false when the user was assigned already.
   */
  async add(taskId: number, userId: number): Promise<{ assignee: TaskAssignee; added: boolean; before: User | null }> {
    return inTransaction(this.repo.manager, async (m) => {
      if (!(await lockLive(sqlRunner(m), [taskId])).length) throw new NotFoundException();
      const repo = m.getRepository(TaskAssignee);
      const rows = await repo.find({ where: { node: { id: taskId } }, relations: { user: true } });
      const existing = rows.find((a) => a.user?.id === userId);
      const others = rows.filter((a) => a !== existing);
      if (others.length) await repo.delete({ node: { id: taskId }, user: { id: Not(userId) } });
      const assignee = existing ?? (await repo.save(repo.create({ node: { id: taskId }, user: { id: userId } })));
      return { assignee, added: !existing, before: others[0]?.user ?? null };
    });
  }

  async remove(taskId: number, userId: number): Promise<void> {
    await this.repo.delete({ node: { id: taskId }, user: { id: userId } });
  }
}
