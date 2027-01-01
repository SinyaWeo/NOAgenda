import { Injectable } from '@nestjs/common';
import { DocumentService } from '../document/document.service';
import { NodeService } from '../node/node.service';
import { NodeType } from '../node/node.entity';

/** Results shown of each kind. */
const SHOWN = 10;

@Injectable()
export class SearchService {
  constructor(
    private readonly nodeService: NodeService,
    private readonly documentService: DocumentService,
  ) {}

  /**
   * The best matches among the projects, tasks and documents the user can access, closest titles first. `moreTasks`,
   * `moreProjects` and `moreDocuments` say that there are others.
   */
  async search(userId: number, q: string) {
    const [tasks, projects, documents] = await Promise.all([
      this.nodeService.findAll({ userId, type: NodeType.TASK, search: q, sort: 'relevance', limit: SHOWN + 1 }),
      this.nodeService.findAll({ userId, type: NodeType.PROJECT, search: q, sort: 'relevance', limit: SHOWN + 1 }),
      this.documentService.search(userId, q, SHOWN + 1),
    ]);
    return {
      tasks: tasks.slice(0, SHOWN),
      projects: projects.slice(0, SHOWN),
      documents: documents.slice(0, SHOWN),
      moreDocuments: documents.length > SHOWN,
      moreTasks: tasks.length > SHOWN,
      moreProjects: projects.length > SHOWN,
    };
  }
}
