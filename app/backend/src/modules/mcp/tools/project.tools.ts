import { z } from 'zod';
import type { KanbanBucket } from '../../kanban-bucket/kanban-bucket.entity';
import type { TaskRelation } from '../../task-relation/task-relation.entity';
import type { User } from '../../user/user.entity';
import { defineTool, McpInputError, type McpTool } from '../mcp-tool';
import { authorView, bucketView, projectView, relationView, userView, type ProjectJson } from '../mcp-views';
import { date, dateFields, id, page, pageOf, priority, status } from './fields';
import { loadProject } from './load';

type Stats = Record<number, { total: number; done: number }>;

const listProjects = defineTool({
  name: 'list_projects',
  title: 'List projects',
  description: 'The projects the user can see, with task counts. Archived ones are left out unless you ask for them.',
  input: z.strictObject({
    search: z.string().trim().min(1).max(100).optional().describe('Words that all occur in the name or description'),
    archived: z.literal(true).optional().describe('Only archived projects (without task counts)'),
    page,
    limit: z.int().min(1).max(200).default(100),
  }),
  run: async ({ search, archived, page: number, limit }, { api, timeZone }) => {
    const scope = { archived: archived && 'only' };
    const [projects, stats, found] = await Promise.all([
      api.get<ProjectJson[]>('/projects', scope),
      archived ? null : api.get<Stats>('/projects/stats'),
      // Searched by the API: the list has only the beginning of long descriptions.
      search ? api.get<ProjectJson[]>('/nodes', { type: 'project', search, ...scope }) : null,
    ]);
    const ids = found && new Set(found.map((p) => p.id));
    const matches = ids ? projects.filter((p) => ids.has(p.id)) : projects;
    const { items, ...rest } = pageOf(matches, number, limit);
    return {
      projects: items.map((p) => {
        const { description: _description, ...view } = projectView(p, timeZone);
        return stats ? { ...view, tasks: stats[p.id] ?? { total: 0, done: 0 } } : view;
      }),
      ...rest,
    };
  },
});

const getProject = defineTool({
  name: 'get_project',
  title: 'Get a project',
  description:
    "One project with its description, the user's access to it (read, write, or admin), its relations to other " +
    'projects and its Kanban buckets (the columns of its board; each stands for a task status). ' +
    'List its tasks with list_tasks.',
  input: z.strictObject({ projectId: id('The project') }),
  run: async ({ projectId }, ctx) => {
    const [project, relations, buckets] = await Promise.all([
      loadProject(projectId, ctx),
      ctx.api.get<TaskRelation[]>(`/projects/${projectId}/relations`),
      ctx.api.get<KanbanBucket[]>(`/projects/${projectId}/buckets`),
    ]);
    return {
      ...projectView(project, ctx.timeZone),
      ...(project.description ? { descriptionAuthor: authorView(project.descriptionBy, ctx.userId) } : {}),
      relations: relations.map((r) => relationView(r, projectId)),
      buckets: buckets.map(bucketView),
    };
  },
});

const name = z.string().trim().min(1).max(255);
const fields = {
  description: z.string().max(20000).optional(),
  status: status.optional(),
  priority: priority.optional(),
};

const createProject = defineTool({
  name: 'create_project',
  title: 'Create a project',
  description: 'Create a project owned by the user, at the top level or inside another project.',
  needs: 'add',
  input: z.strictObject({
    name,
    ...fields,
    startDate: date.optional(),
    dueDate: date.optional(),
    parentProjectId: id('Make it a subproject of this project').optional(),
  }),
  run: async ({ parentProjectId, startDate, dueDate, ...rest }, { api, timeZone }) =>
    projectView(
      await api.post<ProjectJson>('/projects', {
        ...rest,
        ...dateFields({ startDate, dueDate }, timeZone),
        parentId: parentProjectId,
      }),
      timeZone,
    ),
});

const updateProject = defineTool({
  name: 'update_project',
  mayNeedApproval: true,
  title: 'Update a project',
  description:
    "Change a project's name, description, status, priority or dates; fields left out stay as they are, " +
    'null clears a date. To move it, set parentProjectId or toTopLevel (only its owner may). ' +
    'Needs admin access to the project.',
  needs: 'write',
  destructive: true,
  idempotent: true,
  input: z.strictObject({
    projectId: id('The project'),
    name: name.optional(),
    ...fields,
    startDate: date.nullable().optional(),
    dueDate: date.nullable().optional(),
    parentProjectId: id('Move it into this project').optional(),
    toTopLevel: z.literal(true).optional().describe('Move it out of the project it is in'),
  }),
  run: async ({ projectId, parentProjectId, toTopLevel, startDate, dueDate, ...rest }, ctx) => {
    if (parentProjectId !== undefined && toTopLevel) {
      throw new McpInputError('Give either parentProjectId or toTopLevel, not both');
    }
    const { api, timeZone } = ctx;
    const parentId = toTopLevel ? null : parentProjectId;
    const changes = { ...rest, ...dateFields({ startDate, dueDate }, timeZone), parentId };
    if (!Object.values(changes).some((v) => v !== undefined)) throw new McpInputError('Nothing to change');
    await loadProject(projectId, ctx);
    return projectView(await api.put<ProjectJson>(`/projects/${projectId}`, changes), timeZone);
  },
});

const listAssignableUsers = defineTool({
  name: 'list_assignable_users',
  title: 'List people to assign',
  description:
    'People the user can assign tasks to. For a task in a project give the id of the task or the project: everybody ' +
    'who has access to it. Without an id: members of the teams the user manages, for personal tasks.',
  multiUserOnly: true,
  input: z.strictObject({ taskOrProjectId: id('A task or project').optional() }),
  run: async ({ taskOrProjectId }, { api }) => ({
    users: (await api.get<User[]>('/teams/assignable-users', { nodeId: taskOrProjectId })).map(userView),
  }),
});

const duplicateProject = defineTool({
  name: 'duplicate_project',
  title: 'Duplicate a project',
  description:
    'Copy a project (its settings and Kanban buckets, not its tasks or sharing) next to the original. ' +
    'Needs write access to the project.',
  needs: 'add',
  input: z.strictObject({ projectId: id('The project') }),
  run: async ({ projectId }, { api, timeZone }) =>
    projectView(await api.put<ProjectJson>(`/projects/${projectId}/duplicate`, {}), timeZone),
});

const bucketFields = {
  title: z.string().trim().min(1).max(255),
  status: status.describe('Tasks put in the bucket take this status'),
  position: z.int().min(0).max(100000).optional().describe('Order on the board, lowest first'),
};
const taskLimit = z.int().min(0).max(100000).describe('How many tasks it should hold at most (shown as a warning)');

const listBuckets = defineTool({
  name: 'list_buckets',
  title: 'List Kanban buckets',
  description:
    'The Kanban buckets of a project (the columns of its board, in board order; each stands for a task status). ' +
    'Tasks not placed in a bucket by hand show in the first bucket of their status.',
  input: z.strictObject({ projectId: id('The project') }),
  run: async ({ projectId }, { api }) => {
    const buckets = await api.get<KanbanBucket[]>(`/projects/${projectId}/buckets`);
    return { buckets: buckets.map(bucketView) };
  },
});

const createBucket = defineTool({
  name: 'create_bucket',
  title: 'Add a Kanban bucket',
  description: "Add a column to a project's Kanban board. Needs admin access to the project.",
  needs: 'write',
  input: z.strictObject({ projectId: id('The project'), ...bucketFields, limit: taskLimit.optional() }),
  run: async ({ projectId, ...bucket }, { api }) =>
    bucketView(await api.post<KanbanBucket>(`/projects/${projectId}/buckets`, bucket)),
});

const updateBucket = defineTool({
  name: 'update_bucket',
  title: 'Change a Kanban bucket',
  description:
    'Rename, reorder or limit a Kanban bucket, or change its status (its tasks keep theirs and move to another ' +
    'bucket). A project keeps at least one bucket for each status. Needs admin access to the project.',
  needs: 'write',
  destructive: true,
  idempotent: true,
  input: z.strictObject({
    projectId: id('The project'),
    bucketId: id('The bucket (see list_buckets)'),
    title: bucketFields.title.optional(),
    status: bucketFields.status.optional(),
    position: bucketFields.position,
    limit: taskLimit.nullable().optional(),
  }),
  run: async ({ projectId, bucketId, ...changes }, { api }) => {
    if (!Object.values(changes).some((v) => v !== undefined)) throw new McpInputError('Nothing to change');
    return bucketView(await api.put<KanbanBucket>(`/projects/${projectId}/buckets/${bucketId}`, changes));
  },
});

const deleteBucket = defineTool({
  name: 'delete_bucket',
  title: 'Delete a Kanban bucket',
  description:
    'Remove a column of a Kanban board for good. Its tasks stay, in another bucket of the same status. ' +
    'Needs admin access to the project.',
  needs: 'delete',
  destructive: true,
  input: z.strictObject({ projectId: id('The project'), bucketId: id('The bucket (see list_buckets)') }),
  run: async ({ projectId, bucketId }, { api }) => {
    await api.delete(`/projects/${projectId}/buckets/${bucketId}`);
    return { deleted: bucketId };
  },
});

export const PROJECT_TOOLS: McpTool[] = [
  listProjects,
  getProject,
  createProject,
  updateProject,
  duplicateProject,
  listBuckets,
  createBucket,
  updateBucket,
  deleteBucket,
  listAssignableUsers,
];
