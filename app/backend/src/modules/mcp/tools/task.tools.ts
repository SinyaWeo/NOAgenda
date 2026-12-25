import { z } from 'zod';
import { MAX_CHECKLIST_TITLE, type ChecklistItem } from '../../checklist-item/checklist-item.entity';
import type { ChecklistWriteResult } from '../../checklist-item/checklist-item.service';
import type { Comment } from '../../comment/comment.entity';
import type { TaskAssignee } from '../../task-assignee/task-assignee.entity';
import type { TaskLabel } from '../../task-label/task-label.entity';
import { formatLocalDate } from '../mcp-dates';
import { defineTool, McpInputError, type McpTool } from '../mcp-tool';
import {
  authorView,
  checklistItemView,
  commentView,
  labelView,
  repeatView,
  taskView,
  assigneeView,
  type Json,
  type TaskJson,
} from '../mcp-views';
import { MAX_COMMENT_EXCERPT } from '../mcp.constants';
import { boundary, date, dateFields, id, page, pageOf, priority, repeat, repeatFields, status } from './fields';
import { loadTask } from './load';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
/** How many of the newest comments, and of the subtasks, are shown with a task. */
const MAX_COMMENTS = 20;
const MAX_SUBTASKS = 50;
/** Whole comments may be 10 000 characters each. */
const COMMENTS_PER_PAGE = 10;

/** The deadline of the project the task is in (a later due date is allowed, but worth pointing out). */
const projectDueDate = (task: TaskJson, timeZone: string) =>
  formatLocalDate(task.projectDeadline?.date, task.projectDeadline?.hasTime, timeZone);

const title = z.string().trim().min(1).max(255);
const description = z.string().max(20000);
const percentDone = z.int().min(0).max(100);
const bucketId = id(
  'Put it in this Kanban bucket of its project (ids in list_buckets); it takes the status of the bucket, so leave status out',
);
const checklistMode = z
  .boolean()
  .describe('Tick-box items instead of a description. Switching turns description lines into items and back.');

const listTasks = defineTool({
  name: 'list_tasks',
  title: 'List tasks',
  description:
    'List or search the tasks the user can see, with filters that can be combined. Archived tasks, and tasks in ' +
    'archived projects, are left out unless you ask for them. ' +
    'projectId and parentTaskId return only direct children: list the subtasks of a task with parentTaskId. ' +
    'Descriptions are not included, use get_task for them.',
  input: z.strictObject({
    search: z.string().trim().min(1).max(100).optional().describe('Words that all occur in the title or description'),
    projectId: id('Only tasks directly in this project').optional(),
    parentTaskId: id('Only direct subtasks of this task').optional(),
    status: status.optional(),
    excludeDone: z.boolean().optional().describe('Leave out completed tasks'),
    overdue: z.boolean().optional().describe('Only tasks past their due date (add excludeDone for open ones)'),
    inbox: z.boolean().optional().describe("Only unsorted tasks in the user's Inbox"),
    archived: z
      .literal(true)
      .optional()
      .describe('Only tasks archived themselves (for the tasks of an archived project give its projectId instead)'),
    priority: priority.optional(),
    dueAfter: date.optional().describe('Due on or after this day or time'),
    dueBefore: date.optional().describe('Due on or before this day or time'),
    sort: z.enum(['dueDate', 'priority', 'status', 'title', 'createdAt', 'updatedAt', 'position']).default('dueDate'),
    order: z.enum(['asc', 'desc']).default('asc'),
    page,
    limit: z.int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  }),
  run: async (input, { api, timeZone }) => {
    if (input.projectId !== undefined && input.parentTaskId !== undefined) {
      throw new McpInputError('Give either projectId or parentTaskId, not both');
    }
    const tasks = await api.get<TaskJson[]>('/tasks', {
      ...input,
      archived: input.archived && 'only',
      dueAfter: boundary(input.dueAfter, timeZone, 'start'),
      dueBefore: boundary(input.dueBefore, timeZone, 'end'),
    });
    return {
      tasks: tasks.map((t) => taskView(t, timeZone)),
      page: input.page,
      // A full page may be the last one; the next is then empty.
      mayHaveMore: tasks.length === input.limit,
    };
  },
});

const getTask = defineTool({
  name: 'get_task',
  title: 'Get a task',
  description:
    'One task in full: description, repeat rule, labels, assignee, checklist items, the first 50 subtasks and the ' +
    '20 newest comments. For more use list_tasks with parentTaskId, and list_comments (also for shortened ones); ' +
    'reminders, relations and attached files are in get_task_extras.',
  input: z.strictObject({ taskId: id('The task') }),
  run: async ({ taskId }, ctx) => {
    const { api, timeZone, singleUser } = ctx;
    const task = await loadTask(taskId, ctx);
    const [labels, assignees, comments, subtasks, checklist] = await Promise.all([
      api.get<TaskLabel[]>(`/tasks/${taskId}/labels`),
      singleUser ? [] : api.get<TaskAssignee[]>(`/tasks/${taskId}/assignees`),
      api.get<Json<Comment>[]>('/comments', { taskId }),
      api.get<TaskJson[]>('/tasks', { parentTaskId: taskId, limit: MAX_SUBTASKS + 1 }),
      task.isChecklist ? api.get<ChecklistItem[]>(`/tasks/${taskId}/checklist`) : null,
    ]);
    const byAge = [...comments].sort((a, b) => a.id - b.id);
    return {
      ...taskView(task, timeZone),
      description: task.description ?? null,
      ...(task.description ? { descriptionAuthor: authorView(task.descriptionBy, ctx.userId) } : {}),
      repeat: repeatView(task, timeZone),
      projectDueDate: projectDueDate(task, timeZone),
      labels: labels.map((l) => labelView(l.label)),
      ...(singleUser ? {} : { assignee: assignees[0] ? assigneeView(assignees[0]) : null }),
      ...(checklist ? { checklistItems: checklist.map(checklistItemView) } : {}),
      subtasks: subtasks.slice(0, MAX_SUBTASKS).map((t) => taskView(t, timeZone)),
      ...(subtasks.length > MAX_SUBTASKS ? { moreSubtasks: true } : {}),
      commentCount: comments.length,
      comments: byAge.slice(-MAX_COMMENTS).map((c) => commentView(c, timeZone, MAX_COMMENT_EXCERPT)),
    };
  },
});

const listComments = defineTool({
  name: 'list_comments',
  title: 'List comments',
  description: `The comments of a task in full, newest first, ${COMMENTS_PER_PAGE} per page.`,
  input: z.strictObject({ taskId: id('The task'), page }),
  run: async ({ taskId, page: number }, { api, timeZone }) => {
    const comments = (await api.get<Json<Comment>[]>('/comments', { taskId })).sort((a, b) => b.id - a.id);
    const { items, ...rest } = pageOf(comments, number, COMMENTS_PER_PAGE);
    return { comments: items.map((c) => commentView(c, timeZone)), ...rest };
  },
});

const createTask = defineTool({
  name: 'create_task',
  title: 'Create a task',
  description:
    "Create a task in a project, as a subtask of another task, or (with neither) as the user's personal task. " +
    'It is assigned to the user.',
  needs: 'add',
  input: z.strictObject({
    title,
    description: description.optional(),
    projectId: id('The project to put it in').optional(),
    parentTaskId: id('Make it a subtask of this task').optional(),
    status: status.optional(),
    priority: priority.optional(),
    startDate: date.optional(),
    dueDate: date.optional(),
    repeat: repeat.optional(),
    bucketId: bucketId.optional(),
    inbox: z.boolean().optional().describe('Put a personal task in the Inbox, to be sorted later'),
    isChecklist: z
      .boolean()
      .optional()
      .describe('Make it a checklist instead of giving a description; fill it with add_checklist_items'),
  }),
  run: async (input, ctx) => {
    const { projectId, parentTaskId, startDate, dueDate, repeat: rule, ...rest } = input;
    if (projectId !== undefined && parentTaskId !== undefined) {
      throw new McpInputError('Give either projectId or parentTaskId: a subtask is in its parent task’s project');
    }
    if (rest.isChecklist && rest.description) {
      throw new McpInputError('A checklist has items instead of a description: leave the description out');
    }
    const created = await ctx.api.post<TaskJson>('/tasks', {
      ...rest,
      ...dateFields({ startDate, dueDate }, ctx.timeZone),
      ...(rule ? repeatFields(rule, ctx.timeZone) : {}),
      parentId: parentTaskId ?? projectId,
    });
    return taskView(await loadTask(created.id, ctx), ctx.timeZone);
  },
});

const updateTask = defineTool({
  name: 'update_task',
  mayNeedApproval: true,
  title: 'Update a task',
  description:
    'Change a task; fields left out stay as they are, null clears one. Set status to "done" to complete it. ' +
    'To move it, set projectId, parentTaskId, or toPersonal. Completing a repeating task reopens it with the next ' +
    'due date, so it comes back open.',
  needs: 'write',
  destructive: true,
  input: z.strictObject({
    taskId: id('The task'),
    title: title.optional(),
    description: description.optional().describe('Replaces the whole description'),
    status: status.optional(),
    priority: priority.optional(),
    percentDone: percentDone.optional(),
    startDate: date.nullable().optional(),
    dueDate: date.nullable().optional(),
    repeat: repeat.nullable().optional(),
    projectId: id('Move it to this project').optional(),
    parentTaskId: id('Move it under this task').optional(),
    toPersonal: z.literal(true).optional().describe('Move it out of its project or parent task'),
    bucketId: bucketId.optional(),
    inbox: z.literal(false).optional().describe('false takes it out of the Inbox'),
    isChecklist: checklistMode.optional(),
    cycleDue: date
      .nullable()
      .optional()
      .describe(
        'With status "done" on a repeating task: the due date you saw, so that sending this again does not complete ' +
          'the next one too',
      ),
  }),
  run: async (input, ctx) => {
    const { taskId, projectId, parentTaskId, toPersonal, startDate, dueDate, repeat: rule, cycleDue, ...rest } = input;
    if ([projectId, parentTaskId, toPersonal].filter((v) => v !== undefined).length > 1) {
      throw new McpInputError('Give only one of projectId, parentTaskId and toPersonal');
    }
    const parentId = toPersonal ? null : (parentTaskId ?? projectId);
    const changes = {
      ...rest,
      ...dateFields({ startDate, dueDate }, ctx.timeZone),
      ...repeatFields(rule, ctx.timeZone),
      ...(parentId !== undefined ? { parentId } : {}),
    };
    if (!Object.values(changes).some((v) => v !== undefined)) throw new McpInputError('Nothing to change');
    const cycle = cycleDue === undefined ? {} : { cycleDue: dateFields({ dueDate: cycleDue }, ctx.timeZone).dueDate };
    return taskView(await ctx.api.put<TaskJson>(`/tasks/${taskId}`, { ...changes, ...cycle }), ctx.timeZone);
  },
});

const deleteTask = defineTool({
  name: 'delete_task',
  mayNeedApproval: true,
  title: 'Delete a task',
  description:
    'Move a task and its subtasks to the trash, from where they can be restored for a limited time ' +
    '(restore_from_trash). To finish a task use update_task with status "done", to put it away archive_task.',
  needs: 'delete',
  destructive: true,
  input: z.strictObject({ taskId: id('The task') }),
  run: async ({ taskId }, { api }) => {
    await api.delete(`/tasks/${taskId}`);
    return { deleted: taskId };
  },
});

const addComment = defineTool({
  name: 'add_comment',
  mayNeedApproval: true,
  title: 'Comment on a task',
  area: 'comments',
  description: "Add a comment under the user's name. The task's creator and assignee are notified.",
  needs: 'write',
  input: z.strictObject({ taskId: id('The task'), content: z.string().trim().min(1).max(10000) }),
  run: async ({ taskId, content }, ctx) => {
    await loadTask(taskId, ctx);
    const comment = await ctx.api.post<Json<Comment>>('/comments', { taskId, content });
    return { commentId: comment.id, taskId };
  },
});

const assignTask = defineTool({
  name: 'assign_task',
  title: 'Assign a task',
  description:
    'Assign a task to one person, replacing the current assignee; they are notified. null removes the assignee. ' +
    'Find people with list_assignable_users.',
  needs: 'write',
  destructive: true,
  idempotent: true,
  multiUserOnly: true,
  mayNeedApproval: true,
  input: z.strictObject({ taskId: id('The task'), userId: id('The person').nullable() }),
  run: async ({ taskId, userId }, { api }) => {
    if (userId !== null) {
      await api.post(`/tasks/${taskId}/assignees`, { userId });
      return { taskId, assigneeId: userId };
    }
    for (const a of await api.get<TaskAssignee[]>(`/tasks/${taskId}/assignees`)) {
      await api.delete(`/tasks/${taskId}/assignees/${a.user.id}`);
    }
    return { taskId, assigneeId: null };
  },
});

const changeTaskLabels = defineTool({
  name: 'change_task_labels',
  title: 'Change the labels of a task',
  description: 'Add labels to a task or remove them, by id (see list_labels). Returns the labels it has afterwards.',
  needs: 'write',
  destructive: true,
  idempotent: true,
  input: z.strictObject({
    taskId: id('The task'),
    add: z.array(id('A label')).max(20).default([]),
    remove: z.array(id('A label')).max(20).default([]),
  }),
  run: async ({ taskId, add, remove }, { api }) => {
    const path = `/tasks/${taskId}/labels`;
    const load = async () => (await api.get<TaskLabel[]>(path)).map((l) => l.label);
    const present = new Set((await load()).map((l) => l.id));
    for (const labelId of new Set(remove)) if (present.has(labelId)) await api.delete(`${path}/${labelId}`);
    for (const labelId of new Set(add)) {
      if (!present.has(labelId) || remove.includes(labelId)) await api.post(path, { labelId });
    }
    return { taskId, labels: (await load()).map(labelView) };
  },
});

const addChecklistItems = defineTool({
  name: 'add_checklist_items',
  title: 'Add checklist items',
  description: 'Add items at the end of a checklist task (a task with isChecklist; switch it on with update_task).',
  needs: 'add',
  input: z.strictObject({
    taskId: id('The checklist task'),
    items: z.array(z.string().trim().min(1).max(MAX_CHECKLIST_TITLE)).min(1).max(50),
  }),
  run: async ({ taskId, items }, { api }) => {
    for (const item of items) await api.post(`/tasks/${taskId}/checklist`, { title: item });
    return { taskId, items: (await api.get<ChecklistItem[]>(`/tasks/${taskId}/checklist`)).map(checklistItemView) };
  },
});

const updateChecklistItem = defineTool({
  name: 'update_checklist_item',
  title: 'Tick or rename a checklist item',
  description: 'Tick an item off (done: true), untick it, or change its text. Item ids come from get_task.',
  needs: 'write',
  destructive: true,
  idempotent: true,
  input: z.strictObject({
    taskId: id('The checklist task'),
    itemId: id('The item'),
    done: z.boolean().optional(),
    title: z.string().trim().min(1).max(MAX_CHECKLIST_TITLE).optional(),
  }),
  run: async ({ taskId, itemId, ...changes }, { api }) => {
    if (changes.done === undefined && changes.title === undefined) throw new McpInputError('Nothing to change');
    const result = await api.patch<ChecklistWriteResult>(`/tasks/${taskId}/checklist/${itemId}`, changes);
    return { taskId, item: result.item && checklistItemView(result.item), done: result.done, total: result.total };
  },
});

const deleteChecklistItem = defineTool({
  name: 'delete_checklist_item',
  title: 'Delete a checklist item',
  description: 'Remove an item from a checklist for good. To tick it off use update_checklist_item instead.',
  needs: 'write',
  destructive: true,
  input: z.strictObject({ taskId: id('The checklist task'), itemId: id('The item') }),
  run: async ({ taskId, itemId }, { api }) => {
    await api.delete(`/tasks/${taskId}/checklist/${itemId}`);
    return { taskId, deletedItem: itemId };
  },
});

const duplicateTask = defineTool({
  name: 'duplicate_task',
  title: 'Duplicate a task',
  description:
    'Copy a task next to the original, with its labels and checklist items but without subtasks, comments, reminders ' +
    'and files. The copy is open and assigned to the user.',
  needs: 'add',
  input: z.strictObject({ taskId: id('The task') }),
  run: async ({ taskId }, ctx) => {
    const copy = await ctx.api.put<TaskJson>(`/tasks/${taskId}/duplicate`, {});
    return taskView(await loadTask(copy.id, ctx), ctx.timeZone);
  },
});

export const TASK_TOOLS: McpTool[] = [
  listTasks,
  getTask,
  listComments,
  createTask,
  updateTask,
  deleteTask,
  addComment,
  assignTask,
  changeTaskLabels,
  addChecklistItems,
  updateChecklistItem,
  deleteChecklistItem,
  duplicateTask,
];
