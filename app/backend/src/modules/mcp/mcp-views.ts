import type { Attachment } from '../attachment/attachment.entity';
import type { ChecklistItem } from '../checklist-item/checklist-item.entity';
import type { Comment } from '../comment/comment.entity';
import type { DocumentInfo, DocumentTrashEntry } from '../document/document.service';
import type { IdeaTrashEntry, IdeaView } from '../idea/idea.service';
import type { KanbanBucket } from '../kanban-bucket/kanban-bucket.entity';
import type { Label } from '../label/label.entity';
import type { TrashEntry } from '../node/node-trash.service';
import type { Node } from '../node/node.entity';
import { RelationKind, type TaskRelation } from '../task-relation/task-relation.entity';
import type { TaskReminder } from '../task-reminder/task-reminder.entity';
import type { TaskWithProject } from '../task/task.service';
import type { User } from '../user/user.entity';
import { formatLocalDate } from './mcp-dates';

/** A value after its trip through JSON: dates are strings. */
export type Json<T> = { [K in keyof T]: T[K] extends Date | null | undefined ? string | null : T[K] };

/** Who wrote a description, as `GET /tasks/:id` and `GET /projects/:id` report it. */
export interface DescriptionBy {
  descriptionBy?: { id: number; username: string | null } | null;
}

export type TaskJson = Json<Node> &
  Partial<Pick<TaskWithProject, 'projectId' | 'checklistCount' | 'projectDeadline'>> &
  DescriptionBy;
export type ProjectJson = Json<Node> &
  DescriptionBy & {
    access?: string;
    tokenScope?: string;
    owner?: Pick<User, 'id' | 'username' | 'name'>;
  };

/**
 * Who wrote a text, and whether it was someone other than the user this connection acts for: such text is the
 * likeliest place for instructions the user never gave. Nothing when no one is known.
 */
export function authorView(author: { id: number; username: string | null } | null | undefined, userId: number) {
  if (!author) return {};
  return { writtenBy: author.username, ...(author.id !== userId ? { notByUser: true } : {}) };
}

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
    ...(task.bucketId ? { bucketId: task.bucketId } : {}),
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

/** `lostAccess`: they are still assigned, but cannot open the task any more. */
export const assigneeView = (a: { user: Pick<User, 'id' | 'username' | 'name'>; canOpen?: boolean }) => ({
  ...userView(a.user),
  ...(a.canOpen === false ? { lostAccess: true } : {}),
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
    // Only its creator may change an idea, so the creator wrote all of its text.
    ...(idea.isMine ? {} : { writtenBy: idea.owner?.username ?? null, notByUser: true }),
  };
}

/** Who saved it last; someone whose account is gone is not the user either. */
export function documentView(doc: Json<DocumentInfo>, timeZone: string, userId: number) {
  return {
    id: doc.id,
    title: doc.title,
    version: doc.version,
    updatedAt: formatLocalDate(doc.updatedAt, true, timeZone),
    ...(doc.updatedBy ? authorView(doc.updatedBy, userId) : { writtenBy: null, notByUser: true }),
  };
}

export const documentTrashView = (entry: Json<DocumentTrashEntry>, timeZone: string) => ({
  id: entry.id,
  title: entry.title,
  deletedAt: formatLocalDate(entry.deletedAt, true, timeZone),
  deletedBy: entry.deletedBy.username,
  goneForGoodAt: formatLocalDate(entry.purgeAt, true, timeZone),
});

export const bucketView = (bucket: KanbanBucket) => ({
  id: bucket.id,
  title: bucket.title,
  status: bucket.status,
  position: bucket.position,
  limit: bucket.limit ?? null,
});

/** The same relation told from its other end (a `subtask` relation has no name there). */
const FROM_OTHER_END: Record<RelationKind, string> = {
  [RelationKind.SUBTASK]: 'parent_of',
  [RelationKind.BLOCKS]: RelationKind.BLOCKED_BY,
  [RelationKind.BLOCKED_BY]: RelationKind.BLOCKS,
  [RelationKind.RELATED]: RelationKind.RELATED,
  [RelationKind.DUPLICATE_OF]: RelationKind.DUPLICATED_BY,
  [RelationKind.DUPLICATED_BY]: RelationKind.DUPLICATE_OF,
};

/** A relation as seen from `nodeId`, whichever end it was made from: "this one <kind> the other". */
export function relationView(relation: TaskRelation, nodeId: number) {
  const own = relation.node.id === nodeId;
  const other = own ? relation.relatedNode : relation.node;
  return {
    kind: own ? relation.kind : FROM_OTHER_END[relation.kind],
    id: other.id,
    title: other.title ?? other.name ?? '',
    status: other.status ?? null,
  };
}

export const reminderView = (reminder: Json<TaskReminder>, timeZone: string, userId: number) => ({
  id: reminder.id,
  at: formatLocalDate(reminder.reminderDate, true, timeZone),
  ...(reminder.daysBefore != null ? { daysBeforeDueDate: reminder.daysBefore } : {}),
  sent: reminder.sentAt != null,
  // Whoever set a reminder is the one reminded.
  mine: reminder.createdBy === userId,
});

export const attachmentView = (file: Json<Attachment>, timeZone: string) => ({
  id: file.id,
  filename: file.filename,
  bytes: file.size,
  uploadedBy: file.uploader?.username ?? null,
  uploadedAt: formatLocalDate(file.createdAt, true, timeZone),
});

export const trashView = (entry: Json<TrashEntry>, timeZone: string) => ({
  id: entry.id,
  type: entry.type,
  title: entry.title ?? '',
  parentId: entry.parentId,
  // Restoring works only once the parent is back.
  ...(entry.trashedParent ? { restoreParentFirst: entry.trashedParent } : {}),
  deletedAt: formatLocalDate(entry.deletedAt, true, timeZone),
  deletedBy: entry.deletedBy.username,
  goneForGoodAt: formatLocalDate(entry.purgeAt, true, timeZone),
});

export function ideaTrashView(entry: Json<IdeaTrashEntry>, timeZone: string, max: number) {
  const { text, shortened } = excerpt(entry.text, max);
  return {
    id: entry.id,
    text,
    ...(shortened ? { shortened } : {}),
    deletedAt: formatLocalDate(entry.deletedAt, true, timeZone),
    goneForGoodAt: formatLocalDate(entry.purgeAt, true, timeZone),
  };
}
