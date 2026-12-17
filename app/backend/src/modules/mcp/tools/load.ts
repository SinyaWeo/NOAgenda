import { McpInputError, type McpToolContext } from '../mcp-tool';
import type { ProjectJson, TaskJson } from '../mcp-views';

/** /tasks/:id answers for any node the user can read; only a task may pass for one here. */
export async function loadTask(taskId: number, { api }: McpToolContext): Promise<TaskJson> {
  const task = await api.get<TaskJson>(`/tasks/${taskId}`);
  if (task.type !== 'task') throw new McpInputError(`${taskId} is a project, not a task`);
  return task;
}

/** Only answers for a project: routes that change any node by id must not be reached with a task's id. */
export const loadProject = (projectId: number, { api }: McpToolContext): Promise<ProjectJson> =>
  api.get<ProjectJson>(`/projects/${projectId}`);
