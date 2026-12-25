import { Injectable } from '@nestjs/common';
import { NodeService } from '../node/node.service';
import { NodeType } from '../node/node.entity';

/** Results shown of each kind. */
const SHOWN = 10;

@Injectable()
export class SearchService {
  constructor(private readonly nodeService: NodeService) {}

  /**
   * The best matches among the projects and tasks the user can access, closest titles first. `moreTasks` and
   * `moreProjects` say that there are others.
   */
  async search(userId: number, q: string) {
    const [tasks, projects] = await Promise.all([
      this.nodeService.findAll({ userId, type: NodeType.TASK, search: q, sort: 'relevance', limit: SHOWN + 1 }),
      this.nodeService.findAll({ userId, type: NodeType.PROJECT, search: q, sort: 'relevance', limit: SHOWN + 1 }),
    ]);
    return {
      tasks: tasks.slice(0, SHOWN),
      projects: projects.slice(0, SHOWN),
      moreTasks: tasks.length > SHOWN,
      moreProjects: projects.length > SHOWN,
    };
  }
}
