import { NoApiTokenGuard } from '../../modules/auth/no-api-token.guard';
import { APPROVAL_ROUTES } from '../../modules/agent-approval/approval-risk.service';
import { NEEDS_APPROVAL_KEY } from '../decorators/needs-approval.decorator';
import type { ApprovalKind } from '../agent-approval';
import { controllerRoutes } from './controller-routes';

const marked = controllerRoutes()
  .filter((r) => r.meta<ApprovalKind[]>(NEEDS_APPROVAL_KEY)?.length)
  .map((r) => ({ route: `${r.method} ${r.path}`, kinds: r.meta<ApprovalKind[]>(NEEDS_APPROVAL_KEY)! }));

describe('what an API token must have approved', () => {
  it('every marked route has a rule in ApprovalRiskService, and every rule a marked route', () => {
    expect(marked.map((m) => m.route).sort()).toEqual([...APPROVAL_ROUTES].sort());
  });

  it('marks exactly these routes, with these kinds', () => {
    expect(Object.fromEntries(marked.map((m) => [m.route, m.kinds]).sort())).toEqual({
      'DELETE /ideas/:id': ['delete'],
      'DELETE /ideas/:ideaId/documents/:id': ['delete'],
      'DELETE /nodes/:id': ['delete'],
      'DELETE /nodes/:nodeId/documents/:id': ['delete'],
      'DELETE /projects/:id': ['delete'],
      'DELETE /tasks/:id': ['delete'],
      'PATCH /nodes/:id/move': ['move'],
      'POST /comments': ['comment'],
      'POST /ideas/:id/convert': ['move'],
      'POST /tasks/:taskId/assignees': ['share'],
      'POST /tasks/bulk': ['bulk', 'move'],
      'POST /tasks/schedule': ['bulk'],
      'PUT /ideas/:id': ['move'],
      'PUT /nodes/:id': ['move'],
      'PUT /projects/:id': ['move'],
      'PUT /tasks/:id': ['move'],
    });
  });

  it('a token cannot reach any route that deletes a task, project, idea or document without one', () => {
    const deleting = controllerRoutes()
      .filter((r) => r.method === 'DELETE' && /^\/(nodes|tasks|projects|ideas)\/:\w+(\/documents\/:id)?$/.test(r.path))
      .filter((r) => !r.guards.includes(NoApiTokenGuard))
      .filter((r) => !r.meta<ApprovalKind[]>(NEEDS_APPROVAL_KEY)?.includes('delete'))
      .map((r) => r.path);
    expect(deleting).toEqual([]);
  });

  it('nor one that moves things, given a parent', () => {
    const moving = controllerRoutes()
      .filter((r) => /\/move$/.test(r.path) && !r.guards.includes(NoApiTokenGuard))
      .filter((r) => !r.meta<ApprovalKind[]>(NEEDS_APPROVAL_KEY)?.includes('move'))
      .map((r) => r.path);
    expect(moving).toEqual([]);
  });
});
