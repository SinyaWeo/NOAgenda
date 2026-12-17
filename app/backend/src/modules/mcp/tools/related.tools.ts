import { z } from 'zod';
import type { Attachment } from '../../attachment/attachment.entity';
import { PROJECT_RELATION_KINDS, type TaskRelation } from '../../task-relation/task-relation.entity';
import type { TaskReminder } from '../../task-reminder/task-reminder.entity';
import type { User } from '../../user/user.entity';
import { defineTool, McpInputError, type McpTool } from '../mcp-tool';
import { attachmentView, relationView, reminderView, type Json } from '../mcp-views';
import { FILE_PAGE } from '../mcp.constants';
import { date, id, instant, page } from './fields';
import { loadTask } from './load';

const getTaskExtras = defineTool({
  name: 'get_task_extras',
  title: 'Reminders, relations and files of a task',
  description:
    'What get_task leaves out: the reminders of a task, its relations to other tasks (told from this task: ' +
    '"blocks" means it blocks the other one) and its attached files.',
  input: z.strictObject({ taskId: id('The task') }),
  run: async ({ taskId }, ctx) => {
    const { api, timeZone } = ctx;
    await loadTask(taskId, ctx);
    const [me, reminders, relations, files] = await Promise.all([
      api.get<User>('/users/me'),
      api.get<Json<TaskReminder>[]>(`/tasks/${taskId}/reminders`),
      api.get<TaskRelation[]>(`/tasks/${taskId}/relations`),
      api.get<Json<Attachment>[]>('/attachments', { taskId }),
    ]);
    return {
      taskId,
      reminders: reminders.map((r) => reminderView(r, timeZone, me.id)),
      relations: relations.map((r) => relationView(r, taskId)),
      attachments: files.map((f) => attachmentView(f, timeZone)),
    };
  },
});

const addReminder = defineTool({
  name: 'add_reminder',
  title: 'Set a reminder',
  description:
    'Remind the user of a task: at a fixed time (`at`), or some days before its due date (`daysBefore` with ' +
    '`atTime`), which then moves with the due date.',
  needs: 'write',
  input: z.strictObject({
    taskId: id('The task'),
    at: date.optional().describe("YYYY-MM-DDTHH:MM in the user's time zone"),
    daysBefore: z.int().min(0).max(365).optional().describe('0 = on the due date itself'),
    atTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM')
      .optional()
      .describe('HH:MM, with daysBefore'),
  }),
  run: async ({ taskId, at, daysBefore, atTime }, ctx) => {
    if ((at === undefined) === (daysBefore === undefined) || (daysBefore === undefined) !== (atTime === undefined)) {
      throw new McpInputError('Give either `at`, or both `daysBefore` and `atTime`');
    }
    await loadTask(taskId, ctx);
    const body = at === undefined ? { daysBefore, atTime } : { reminderDate: instant(at, ctx.timeZone) };
    const reminder = await ctx.api.post<Json<TaskReminder>>(`/tasks/${taskId}/reminders`, body);
    return { taskId, reminder: reminderView(reminder, ctx.timeZone, reminder.createdBy ?? 0) };
  },
});

const deleteReminder = defineTool({
  name: 'delete_reminder',
  title: 'Remove a reminder',
  description:
    'Remove a reminder from a task (ids in get_task_extras). Leave those of other people (mine: false) alone ' +
    'unless the user asks for it.',
  needs: 'write',
  destructive: true,
  input: z.strictObject({ taskId: id('The task'), reminderId: id('The reminder') }),
  run: async ({ taskId, reminderId }, { api }) => {
    await api.delete(`/tasks/${taskId}/reminders/${reminderId}`);
    return { taskId, deletedReminder: reminderId };
  },
});

const relation = {
  between: z.enum(['tasks', 'projects']).describe('A relation links two tasks or two projects'),
  id: id('The task or project the relation is told from'),
  kind: z.enum(PROJECT_RELATION_KINDS).describe('"blocks": the first blocks the other; "blocked_by": the reverse'),
  otherId: id('The other task or project'),
};

const addRelation = defineTool({
  name: 'add_relation',
  title: 'Relate two tasks or projects',
  description:
    'Link two tasks or two projects: one blocks the other, duplicates it, or is just related. For a subtask or ' +
    'subproject set its parent with update_task or update_project instead. Between projects it needs admin access.',
  needs: 'write',
  input: z.strictObject(relation),
  run: async ({ between, id: ownId, kind, otherId }, { api }) => {
    const other = between === 'tasks' ? { relatedTaskId: otherId } : { relatedProjectId: otherId };
    await api.post(`/${between}/${ownId}/relations`, { ...other, kind });
    return { id: ownId, kind, otherId };
  },
});

const removeRelation = defineTool({
  name: 'remove_relation',
  title: 'Remove a relation',
  description:
    'Remove a relation between two tasks or two projects, as get_task_extras or get_project shows it. The tasks or ' +
    'projects themselves stay.',
  needs: 'write',
  destructive: true,
  input: z.strictObject(relation),
  run: async ({ between, id: ownId, kind, otherId }, { api }) => {
    const path = (nodeId: number) => `/${between}/${nodeId}/relations`;
    // It is stored, and removed, from the end it was made from.
    const found = (await api.get<TaskRelation[]>(path(ownId))).filter((r) => {
      const seen = relationView(r, ownId);
      return seen.kind === kind && seen.id === otherId;
    });
    if (!found.length) throw new McpInputError('There is no such relation');
    for (const r of found) await api.delete(`${path(r.node.id)}/${r.kind}/${r.relatedNode.id}`);
    return { removed: { id: ownId, kind, otherId } };
  },
});

/** Word, Excel, zip and the like are not text; a PDF may pass for it. */
const readAttachment = defineTool({
  name: 'read_attachment',
  title: 'Read an attached text file',
  description: `The content of an attached text file (plain text, CSV, JSON), ${FILE_PAGE} characters per page. Other kinds of files can only be opened in the app. Ids are in get_task_extras.`,
  input: z.strictObject({ attachmentId: id('The file'), page }),
  run: async ({ attachmentId, page: number }, { api }) => {
    const { filename } = await api.get<Attachment>(`/attachments/${attachmentId}`);
    const text = await api.getText(`/attachments/${attachmentId}/download`);
    if (text === null || text.startsWith('%PDF-')) {
      throw new McpInputError(`"${filename}" is not a text file: it can only be opened in the app`);
    }
    const start = (number - 1) * FILE_PAGE;
    return {
      id: attachmentId,
      filename,
      page: number,
      pages: Math.max(1, Math.ceil(text.length / FILE_PAGE)),
      content: text.slice(start, start + FILE_PAGE),
    };
  },
});

export const RELATED_TOOLS: McpTool[] = [
  getTaskExtras,
  addReminder,
  deleteReminder,
  addRelation,
  removeRelation,
  readAttachment,
];
