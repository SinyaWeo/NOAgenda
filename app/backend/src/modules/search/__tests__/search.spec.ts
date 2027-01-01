import { SearchController } from '../search.controller';
import { SearchService } from '../search.service';
import { NodeType } from '../../node/node.entity';
import type { DocumentService } from '../../document/document.service';
import type { NodeService } from '../../node/node.service';
import { asMock, authReq, type Mocks } from '../../../common/__tests__/test-utils';

const searching = (nodes: Mocks, documents: object[] = []) =>
  new SearchService(asMock<NodeService>(nodes), asMock<DocumentService>({ search: async () => documents }));

describe('SearchService', () => {
  it('queries tasks and projects scoped to the user, closest titles first, one more than it shows', async () => {
    const nodes: Mocks = {
      findAll: jest.fn(async (f: { type: NodeType }) => (f.type === NodeType.TASK ? [{ id: 1 }] : [{ id: 2 }])),
    };
    const out = await searching(nodes).search(7, 'foo');
    expect(nodes.findAll).toHaveBeenCalledWith({
      userId: 7,
      type: NodeType.TASK,
      search: 'foo',
      sort: 'relevance',
      limit: 11,
    });
    expect(nodes.findAll).toHaveBeenCalledWith({
      userId: 7,
      type: NodeType.PROJECT,
      search: 'foo',
      sort: 'relevance',
      limit: 11,
    });
    expect(out).toEqual({
      tasks: [{ id: 1 }],
      projects: [{ id: 2 }],
      documents: [],
      moreTasks: false,
      moreProjects: false,
      moreDocuments: false,
    });
  });

  it('says when there is more than it shows', async () => {
    const eleven = Array.from({ length: 11 }, (_, id) => ({ id }));
    const nodes: Mocks = {
      findAll: jest.fn(async (f: { type: NodeType }) => (f.type === NodeType.TASK ? eleven : eleven.slice(1))),
    };
    const out = await searching(nodes, eleven).search(7, 'foo');
    expect([out.tasks.length, out.moreTasks, out.projects.length, out.moreProjects]).toEqual([10, true, 10, false]);
    expect([out.documents.length, out.moreDocuments]).toEqual([10, true]);
  });

  it('propagates errors from the node service', async () => {
    const nodes: Mocks = { findAll: jest.fn().mockRejectedValue(new Error('db')) };
    await expect(searching(nodes).search(7, 'foo')).rejects.toThrow('db');
  });
});

describe('SearchController', () => {
  let service: Mocks;
  let controller: SearchController;
  const req = authReq(7);

  beforeEach(() => {
    service = { search: jest.fn(async () => ({ tasks: [1], projects: [] })) };
    controller = new SearchController(asMock<SearchService>(service));
  });

  it.each([undefined, null, 42, ['ab'], { a: 1 }, '', ' a ', 'a', '   '])(
    'returns empty results without searching for q=%j',
    async (q) => {
      await expect(controller.search(q, req)).resolves.toEqual({
        tasks: [],
        projects: [],
        documents: [],
        moreTasks: false,
        moreProjects: false,
        moreDocuments: false,
      });
      expect(service.search).not.toHaveBeenCalled();
    },
  );

  it('trims the query and uses the authenticated user', async () => {
    await controller.search('  hello  ', req);
    expect(service.search).toHaveBeenCalledWith(7, 'hello');
  });

  it('truncates overly long queries to 100 chars', async () => {
    await controller.search('x'.repeat(500), req);
    expect(service.search).toHaveBeenCalledWith(7, 'x'.repeat(100));
  });
});
