import type { ChecklistItem } from '../checklist-item/checklist-item.entity';
import type { Comment } from '../comment/comment.entity';
import type { IdeaView } from '../idea/idea.service';
import type { Label } from '../label/label.entity';
import type { Node } from '../node/node.entity';
import type { TaskWithProject } from '../task/task.service';
import type { User } from '../user/user.entity';
import { formatLocalDate } from './mcp-dates';

/** A value after its trip through JSON: dates are strings. */
export type Json<T> = { [K in keyof T]: T[K] extends Date | null | undefined ? string | null : T[K] };

export type TaskJson = Json<Node> & Partial<Pick<TaskWithProject, 'projectId' | 'checklistCount' | 'projectDeadline'>>;
export type ProjectJson = Json<Node> & {
  access?: string;
  tokenScope?: string;
  owner?: Pick<User, 'id' | 'username' | 'name'>;
};

/** The start of a long text, marked as such so an agent does not take it for the whole. */
function excerpt(text: string, max: number): { text: string; shortened: boolean } {
  const chars = text.length > max ? [...text.slice(0, max + 1)] : [];
  return chars.length ? { text: `${chars.slice(0, -1).join('')}…`, shortened: true } : { text, shortened: false };
}

/** What agents get is picked field by field: short, and a column added to an entity does not leak by itself. */
export function taskView(task: TaskJson, timeZone: string) {
  const projectId = task.projectId ?? null;
  return {
    id: task.id,
    title: task.title ?? '',
    status: task.status ?? 'open',
    priority: task.priority || null,
    startDate: formatLocalDate(task.startDate, task.startHasTime, timeZone),
    dueDate: formatLocalDate(task.dueDate, task.dueHasTime, timeZone),
    projectId,
    parentTaskId: task.parentId != null && task.parentId !== projectId ? task.parentId : null,
    percentDone: task.percentDone ?? 0,
    ...(task.inbox ? { inbox: true } : {}),
    ...(task.isArchived ? { archived: true } : {}),
    ...(task.repeatAfter ? { repeats: true } : {}),
    ...(task.isChecklist ? { checklist: task.checklistCount ?? { done: 0, total: 0 } } : {}),
  };
}

export function repeatView(task: TaskJson, timeZone: string) {
  if (!task.repeatAfter) return null;
  return {
    mode: task.repeatMode ?? 'default',
    every: task.repeatAfter,
    weekdays: task.repeatWeekdays ?? null,
    until: formatLocalDate(task.repeatUntil, false, timeZone),
    count: task.repeatCount ?? null,
  };
}

export function projectView(project: ProjectJson, timeZone: string) {
  return {
    id: project.id,
    name: project.name ?? '',
    description: project.description ?? null,
    status: project.status ?? null,
    startDate: formatLocalDate(project.startDate, project.startHasTime, timeZone),
    dueDate: formatLocalDate(project.dueDate, project.dueHasTime, timeZone),
    parentProjectId: project.parentId ?? null,
    ...(project.isArchived ? { archived: true } : {}),
    ...(project.access ? { access: project.access } : {}),
    // Only for a token limited to chosen projects: what this connection itself may do there.
    ...(project.tokenScope ? { connectionMay: project.tokenScope } : {}),
    ...(project.owner ? { owner: userView(project.owner) } : {}),
  };
}

export const userView = (user: Pick<User, 'id' | 'username' | 'name'>) => ({
  id: user.id,
  username: user.username,
  name: user.name ?? null,
});

export const labelView = (label: Pick<Label, 'id' | 'title'>) => ({ id: label.id, title: label.title });

export const checklistItemView = (item: Pick<ChecklistItem, 'id' | 'title' | 'done'>) => ({
  id: item.id,
  title: item.title,
  done: item.done,
});

export function commentView(comment: Json<Comment>, timeZone: string, max = Infinity) {
  const { text, shortened } = excerpt(comment.content, max);
  return {
    id: comment.id,
    author: comment.author?.username ?? null,
    createdAt: formatLocalDate(comment.createdAt, true, timeZone),
    content: text,
    ...(shortened ? { shortened } : {}),
  };
}

export function ideaView(idea: Json<IdeaView>, timeZone: string, max = Infinity) {
  const { text, shortened } = excerpt(idea.text, max);
  return {
    id: idea.id,
    text,
    ...(shortened ? { shortened } : {}),
    done: idea.done,
    createdAt: formatLocalDate(idea.createdAt, true, timeZone),
    project: idea.project,
    ...(idea.inbox ? { inbox: true } : {}),
    ...(idea.isMine ? {} : { sharedBy: idea.owner?.username ?? null }),
  };
}
