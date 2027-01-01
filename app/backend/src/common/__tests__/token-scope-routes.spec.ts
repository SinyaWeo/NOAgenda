import { NoApiTokenGuard } from '../../modules/auth/no-api-token.guard';
import { UserRole } from '../../modules/user/user-role.enum';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { LIMITED_TOKENS_KEY } from '../decorators/limited-tokens.decorator';
import { TOKEN_NEEDS_KEY } from '../decorators/token-needs.decorator';
import { SAFE_METHODS, scopeForMethod } from '../guards/jwt-auth.guard';
import type { TokenArea } from '../token-limit';
import type { TokenScope } from '../token-scope';
import { controllerRoutes } from './controller-routes';

/** Routes an API token can reach that change something, with the scope each needs. */
const routes = controllerRoutes()
  .filter((r) => !SAFE_METHODS.has(r.method) && !r.meta(IS_PUBLIC_KEY) && !r.guards.includes(NoApiTokenGuard))
  .filter((r) => !r.meta<UserRole[]>(ROLES_KEY)?.includes(UserRole.ADMIN))
  .map((r) => ({
    route: `${r.method} ${r.path}`,
    needs: r.meta<TokenScope>(TOKEN_NEEDS_KEY) ?? scopeForMethod(r.method),
  }));
const needing = (scope: TokenScope) =>
  routes
    .filter((r) => r.needs === scope)
    .map((r) => r.route)
    .sort();

describe('what each API token scope may change', () => {
  it('read: nothing (the MCP endpoint leaves it to the routes its tools call)', () => {
    expect(needing('read')).toEqual(['ALL /mcp']);
  });

  it('add: only routes that create', () => {
    expect(needing('add')).toEqual([
      'POST /ideas',
      'POST /ideas/:ideaId/documents',
      'POST /import/:source',
      'POST /labels',
      'POST /nodes',
      'POST /nodes/:nodeId/documents',
      'POST /projects',
      'POST /tasks',
      'POST /tasks/:taskId/checklist',
      'POST /templates/:id/use',
      'POST /templates/builtin/:key/use',
      'PUT /nodes/:id/duplicate',
      'PUT /projects/:id/duplicate',
      'PUT /tasks/:id/duplicate',
    ]);
  });

  it('write: a DELETE only where it edits a task, a project link or a reaction', () => {
    expect(needing('write').filter((r) => r.startsWith('DELETE'))).toEqual([
      'DELETE /projects/:projectId/relations/:kind/:relatedProjectId',
      'DELETE /reactions',
      'DELETE /tasks/:taskId/assignees/:userId',
      'DELETE /tasks/:taskId/checklist/:itemId',
      'DELETE /tasks/:taskId/labels/:labelId',
      'DELETE /tasks/:taskId/relations/:kind/:relatedTaskId',
      'DELETE /tasks/:taskId/reminders/:id',
    ]);
  });

  it('delete: only what goes to the trash, plus the accepted exceptions', () => {
    // Content with no trash is deleted for good, so it needs NoApiTokenGuard. Accepted exceptions: a Kanban bucket
    // (only the column: its tasks stay, with their status), access of people and teams, which is no content, and, with `write` above, parts of a task, whose removal
    // is in the activity log and can be undone (Settings > API tokens) or is as easy to set again (a reminder).
    expect(needing('delete').filter((r) => r.startsWith('DELETE'))).toEqual([
      'DELETE /ideas/:id',
      'DELETE /ideas/:ideaId/documents/:id',
      'DELETE /nodes/:id',
      'DELETE /nodes/:nodeId/documents/:id',
      'DELETE /projects/:id',
      'DELETE /projects/:projectId/buckets/:id',
      'DELETE /projects/:projectId/teams/:teamId',
      'DELETE /projects/:projectId/users/:userId',
      'DELETE /tasks/:id',
      'DELETE /team-members/:id',
    ]);
  });

  it('write: nothing that archives or restores from the trash', () => {
    expect(needing('write').filter((r) => /archive|trash/.test(r))).toEqual([]);
    expect(needing('archive')).toEqual([
      'PATCH /nodes/:id/archive',
      'PATCH /nodes/:id/unarchive',
      'PATCH /projects/:id/archive',
      'PATCH /projects/:id/unarchive',
    ]);
    expect(needing('delete').filter((r) => !r.startsWith('DELETE'))).toEqual([
      'POST /ideas/:id/restore',
      'POST /ideas/:ideaId/documents/:id/restore',
      'POST /nodes/:nodeId/documents/:id/restore',
      'POST /trash/:id/restore',
    ]);
  });
});

describe('what an API token limited to chosen projects may reach at all', () => {
  const inArea = (area: TokenArea) =>
    controllerRoutes()
      .filter((r) => r.meta(LIMITED_TOKENS_KEY) === area && !r.guards.includes(NoApiTokenGuard))
      .map((r) => `${r.method} ${r.path}`)
      .sort();

  it('open, comments and ideas: exactly these', () => {
    expect(inArea('open')).toEqual([
      'ALL /mcp',
      'GET /approvals/mine',
      'GET /approvals/mine/:id',
      'GET /labels',
      'GET /users/me',
    ]);
    expect(inArea('comments')).toEqual(['POST /comments']);
    expect(inArea('ideas')).toEqual([
      'DELETE /ideas/:id',
      'DELETE /ideas/:ideaId/documents/:id',
      'GET /ideas',
      'GET /ideas/:id/history',
      'GET /ideas/:ideaId/documents',
      'GET /ideas/:ideaId/documents/:id',
      'GET /ideas/:ideaId/documents/:id/history',
      'GET /ideas/:ideaId/documents/trash',
      'GET /ideas/trash',
      'PATCH /ideas/:ideaId/documents/:id/order',
      'POST /ideas',
      'POST /ideas/:id/convert',
      'POST /ideas/:id/history/:revisionId/restore',
      'POST /ideas/:id/restore',
      'POST /ideas/:ideaId/documents',
      'POST /ideas/:ideaId/documents/:id/history/:revisionId/restore',
      'POST /ideas/:ideaId/documents/:id/restore',
      'PUT /ideas/:id',
      'PUT /ideas/:ideaId/documents/:id',
    ]);
  });

  it('projects and tasks: only controllers that check every item they touch (add one only after checking that)', () => {
    const heads = new Set(
      inArea('nodes').map((r) => r.replace(/^\w+ /, '').replace(/\/:(id|itemId|labelId|userId)\b.*/, '')),
    );
    expect([...heads].sort()).toMatchInlineSnapshot(`
      [
        "/activity",
        "/attachments",
        "/attachments/upload",
        "/comments",
        "/dependencies",
        "/node-revisions",
        "/nodes",
        "/nodes/:nodeId/documents",
        "/nodes/:nodeId/documents/trash",
        "/projects",
        "/projects/:projectId/buckets",
        "/projects/:projectId/relations",
        "/projects/:projectId/relations/:kind/:relatedProjectId",
        "/projects/stats",
        "/reactions",
        "/search",
        "/tasks",
        "/tasks/:taskId/assignees",
        "/tasks/:taskId/checklist",
        "/tasks/:taskId/checklist/order",
        "/tasks/:taskId/labels",
        "/tasks/:taskId/relations",
        "/tasks/:taskId/relations/:kind/:relatedTaskId",
        "/tasks/:taskId/reminders",
        "/tasks/bulk",
        "/tasks/count",
        "/tasks/occurrences",
        "/tasks/schedule",
        "/teams/assignable-users",
        "/trash",
      ]
    `);
  });
});
