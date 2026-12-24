import { z } from 'zod';
import type { IdeaTrashEntry, IdeaView } from '../../idea/idea.service';
import { TRASH_PAGE, type TrashEntry } from '../../node/node-trash.service';
import type { McpApi } from '../mcp-api';
import type { Node } from '../../node/node.entity';
import { defineTool, type McpTool } from '../mcp-tool';
import { ideaTrashView, ideaView, projectView, taskView, trashView, type Json, type ProjectJson } from '../mcp-views';
import { MAX_LISTED_TEXT } from '../mcp.constants';
import { id, page, pageOf } from './fields';
import { loadProject, loadTask } from './load';

/**
 * Putting things away and bringing them back. Nothing here deletes for good: the routes that do refuse API
 * tokens. The kind is checked first, because the archive and delete routes take any node's id.
 */

const archiveProject = defineTool({
  name: 'archive_project',
  title: 'Archive a project',
  description:
    'Put a project away with everything in it: hidden from lists and read-only until unarchive_project. ' +
    'Its public links stop working for good. Needs admin access to the project.',
  needs: 'archive',
  destructive: true,
  input: z.strictObject({ projectId: id('The project') }),
  run: async ({ projectId }, ctx) => {
    await loadProject(projectId, ctx);
    return projectView(await ctx.api.patch<ProjectJson>(`/projects/${projectId}/archive`, {}), ctx.timeZone);
  },
});

const unarchiveProject = defineTool({
  name: 'unarchive_project',
  title: 'Unarchive a project',
  description:
    'Bring an archived project back (find it with list_projects, archived: true). One inside an archived ' +
    'project comes back with that project.',
  needs: 'archive',
  idempotent: true,
  input: z.strictObject({ projectId: id('The project') }),
  run: async ({ projectId }, ctx) => {
    await loadProject(projectId, ctx);
    return projectView(await ctx.api.patch<ProjectJson>(`/projects/${projectId}/unarchive`, {}), ctx.timeZone);
  },
});

const deleteProject = defineTool({
  name: 'delete_project',
  mayNeedApproval: true,
  title: 'Delete a project',
  description:
    'Move a project with all its tasks and subprojects to the trash, from where it can be restored for a limited ' +
    'time (restore_from_trash). Projects of other people inside it are not deleted: they move to their ' +
    "owners' top level and stay there after a restore. Only its owner may. To keep it but put it away use archive_project.",
  needs: 'delete',
  destructive: true,
  input: z.strictObject({ projectId: id('The project') }),
  run: async ({ projectId }, ctx) => {
    await loadProject(projectId, ctx);
    await ctx.api.delete(`/projects/${projectId}`);
    return { deleted: projectId };
  },
});

const archiveTask = defineTool({
  name: 'archive_task',
  title: 'Archive a task',
  description:
    'Put a task away with its subtasks: hidden from lists and read-only until unarchive_task. Its public links ' +
    'stop working for good. To finish a task use update_task with status "done" instead.',
  needs: 'archive',
  destructive: true,
  input: z.strictObject({ taskId: id('The task') }),
  run: async ({ taskId }, ctx) => {
    await loadTask(taskId, ctx);
    await ctx.api.patch(`/nodes/${taskId}/archive`, {});
    return taskView(await loadTask(taskId, ctx), ctx.timeZone);
  },
});

const unarchiveTask = defineTool({
  name: 'unarchive_task',
  title: 'Unarchive a task',
  description:
    'Bring an archived task back (find it with list_tasks, archived: true). One inside an archived project or ' +
    'task comes back with that one.',
  needs: 'archive',
  idempotent: true,
  input: z.strictObject({ taskId: id('The task') }),
  run: async ({ taskId }, ctx) => {
    await loadTask(taskId, ctx);
    await ctx.api.patch(`/nodes/${taskId}/unarchive`, {});
    return taskView(await loadTask(taskId, ctx), ctx.timeZone);
  },
});

/** The first `count` entries of a trash and what comes on the same page of the API, which gives TRASH_PAGE at a time. */
async function trashUpTo<T extends { id: number; deletedAt: string | null }>(
  api: McpApi,
  path: string,
  count: number,
): Promise<T[]> {
  const all: T[] = [];
  for (let next = path; ;) {
    const part = await api.get<T[]>(next);
    all.push(...part);
    const last = part[part.length - 1];
    // One more than asked for, so `total` says that there is another page.
    if (part.length < TRASH_PAGE || all.length > count) return all;
    next = `${path}?before=${encodeURIComponent(last.deletedAt ?? '')}&beforeId=${last.id}`;
  }
}

const listTrash = defineTool({
  name: 'list_trash',
  title: 'List the trash',
  description:
    'Deleted tasks and projects that can still be restored, newest first. What was deleted along with one ' +
    '(subtasks, tasks of a project) is not listed separately. For ideas use list_deleted_ideas.',
  input: z.strictObject({ page, limit: z.int().min(1).max(200).default(50) }),
  run: async ({ page: number, limit }, { api, timeZone }) => {
    const { items, ...rest } = pageOf(await trashUpTo<Json<TrashEntry>>(api, '/trash', number * limit), number, limit);
    return { trash: items.map((e) => trashView(e, timeZone)), ...rest };
  },
});

const restoreFromTrash = defineTool({
  name: 'restore_from_trash',
  title: 'Restore a task or project',
  description:
    'Take a task or project out of the trash (see list_trash), with everything deleted along with it. ' +
    'If what it was in is in the trash too, restore that first.',
  needs: 'delete',
  input: z.strictObject({ taskOrProjectId: id('The deleted task or project') }),
  run: async ({ taskOrProjectId }, { api }) => {
    const node = await api.post<Json<Node>>(`/trash/${taskOrProjectId}/restore`, {});
    return { restored: node.id, type: node.type, title: node.name ?? node.title ?? '' };
  },
});

const deleteIdea = defineTool({
  name: 'delete_idea',
  mayNeedApproval: true,
  title: 'Delete an idea',
  area: 'ideas',
  description:
    "Move one of the user's own ideas to the trash, from where it can be restored for a limited time " +
    '(restore_idea). To tick it off use update_idea with done: true.',
  needs: 'delete',
  destructive: true,
  input: z.strictObject({ ideaId: id('The idea') }),
  run: async ({ ideaId }, { api }) => {
    await api.delete(`/ideas/${ideaId}`);
    return { deleted: ideaId };
  },
});

const listDeletedIdeas = defineTool({
  name: 'list_deleted_ideas',
  title: 'List deleted ideas',
  area: 'ideas',
  description: "The user's ideas in the trash. Long texts are shortened (marked `shortened`).",
  input: z.strictObject({ page, limit: z.int().min(1).max(200).default(50) }),
  run: async ({ page: number, limit }, { api, timeZone }) => {
    const { items, ...rest } = pageOf(
      await trashUpTo<Json<IdeaTrashEntry>>(api, '/ideas/trash', number * limit),
      number,
      limit,
    );
    return { ideas: items.map((e) => ideaTrashView(e, timeZone, MAX_LISTED_TEXT)), ...rest };
  },
});

const restoreIdea = defineTool({
  name: 'restore_idea',
  title: 'Restore an idea',
  area: 'ideas',
  description: 'Take an idea out of the trash (see list_deleted_ideas).',
  needs: 'delete',
  input: z.strictObject({ ideaId: id('The deleted idea') }),
  run: async ({ ideaId }, { api, timeZone }) =>
    ideaView(await api.post<Json<IdeaView>>(`/ideas/${ideaId}/restore`, {}), timeZone),
});

export const TRASH_TOOLS: McpTool[] = [
  archiveProject,
  unarchiveProject,
  deleteProject,
  archiveTask,
  unarchiveTask,
  listTrash,
  restoreFromTrash,
  deleteIdea,
  listDeletedIdeas,
  restoreIdea,
];
