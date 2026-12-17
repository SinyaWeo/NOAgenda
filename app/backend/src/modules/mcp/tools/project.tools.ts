import { z } from 'zod';
import type { User } from '../../user/user.entity';
import { defineTool, McpInputError, type McpTool } from '../mcp-tool';
import { projectView, userView, type ProjectJson } from '../mcp-views';
import { date, dateFields, id, page, pageOf, priority, status } from './fields';

type Stats = Record<number, { total: number; done: number }>;

const listProjects = defineTool({
  name: 'list_projects',
  title: 'List projects',
  description: 'The projects the user can see, with task counts. Archived ones are left out.',
  input: z.strictObject({
    search: z.string().trim().min(1).max(100).optional().describe('Text in the name or description'),
    page,
    limit: z.int().min(1).max(200).default(100),
  }),
  run: async ({ search, page: number, limit }, { api, timeZone }) => {
    const [projects, stats] = await Promise.all([
      api.get<ProjectJson[]>('/projects'),
      api.get<Stats>('/projects/stats'),
    ]);
    const needle = search?.toLowerCase();
    const matches = projects.filter(
      (p) => !needle || `${p.name ?? ''}\n${p.description ?? ''}`.toLowerCase().includes(needle),
    );
    const { items, ...rest } = pageOf(matches, number, limit);
    return {
      projects: items.map((p) => {
        const { description: _description, ...view } = projectView(p, timeZone);
        return { ...view, tasks: stats[p.id] ?? { total: 0, done: 0 } };
      }),
      ...rest,
    };
  },
});

const getProject = defineTool({
  name: 'get_project',
  title: 'Get a project',
  description:
    "One project with its description and the user's access to it (read, write, or admin). " +
    'List its tasks with list_tasks.',
  input: z.strictObject({ projectId: id('The project') }),
  run: async ({ projectId }, { api, timeZone }) =>
    projectView(await api.get<ProjectJson>(`/projects/${projectId}`), timeZone),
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
  title: 'Update a project',
  description:
    "Change a project's name, description, status, priority or dates; fields left out stay as they are, " +
    'null clears a date. Needs admin access to the project.',
  needs: 'write',
  destructive: true,
  idempotent: true,
  input: z.strictObject({
    projectId: id('The project'),
    name: name.optional(),
    ...fields,
    startDate: date.nullable().optional(),
    dueDate: date.nullable().optional(),
  }),
  run: async ({ projectId, startDate, dueDate, ...rest }, { api, timeZone }) => {
    const changes = { ...rest, ...dateFields({ startDate, dueDate }, timeZone) };
    if (!Object.values(changes).some((v) => v !== undefined)) throw new McpInputError('Nothing to change');
    return projectView(await api.put<ProjectJson>(`/projects/${projectId}`, changes), timeZone);
  },
});

const listAssignableUsers = defineTool({
  name: 'list_assignable_users',
  title: 'List people to assign',
  description:
    'People the user can assign tasks to: members of the teams they manage. Give a task or project id to get ' +
    'only those who have access to it.',
  multiUserOnly: true,
  input: z.strictObject({ taskOrProjectId: id('A task or project').optional() }),
  run: async ({ taskOrProjectId }, { api }) => ({
    users: (await api.get<User[]>('/teams/assignable-users', { nodeId: taskOrProjectId })).map(userView),
  }),
});

export const PROJECT_TOOLS: McpTool[] = [listProjects, getProject, createProject, updateProject, listAssignableUsers];
