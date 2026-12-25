import { In, type EntityManager } from 'typeorm';
import { ChecklistItem, MAX_CHECKLIST_ITEMS, MAX_CHECKLIST_TITLE } from '../checklist-item/checklist-item.entity';

export const ONLY_TASKS_CHECKLIST = 'Only tasks can be checklists';
/** What a `text` column holds. */
export const MAX_TEXT_BYTES = 65535;
export const CHECKLIST_TOO_LONG = 'This checklist is too long to become one text';

export interface ChecklistCount {
  done: number;
  total: number;
}

/** A line with a list marker ("- ", "* ", "1. ", "[ ] ", "- [x] ") loses it when it becomes an item. */
const MARKER = /^(?:[-*•+]\s+|\d+[.)]\s+)?(?:\[[ xX]\]\s*)?/;

/** Each non-empty line of a description becomes one item title (at most `MAX_CHECKLIST_ITEMS`). */
export function linesToItems(text: string | null | undefined): string[] {
  return (text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim().replace(MARKER, '').trim().slice(0, MAX_CHECKLIST_TITLE))
    .filter((l) => l.length > 0)
    .slice(0, MAX_CHECKLIST_ITEMS);
}

/** The items as description lines, after whatever description the task already had. */
export function itemsToText(description: string | null | undefined, titles: string[]): string {
  const head = (description ?? '').trim();
  const body = titles.join('\n');
  return head && body ? `${head}\n\n${body}` : head || body;
}

/** An item as the undo of a switch to text puts it back, its id included: older entries refer to it. */
export interface KeptItem {
  id: number;
  title: string;
  position: number;
  done: boolean;
  doneAt: string | null;
}

/** What a switch between text and checklist does: the items the task ends up with, and the ones it had. */
export interface ChecklistSwitch {
  items: string[];
  before: KeptItem[];
}

/** The items of a task, in order, as `KeptItem`s. */
export async function checklistSnapshot(m: EntityManager, nodeId: number): Promise<KeptItem[]> {
  const rows = await m.getRepository(ChecklistItem).find({ where: { nodeId }, order: { position: 'ASC', id: 'ASC' } });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    position: r.position,
    done: !!r.done,
    doneAt: r.doneAt ? new Date(r.doneAt).toISOString() : null,
  }));
}

/** Item titles of a task, in order. */
export async function checklistTitles(m: EntityManager, nodeId: number): Promise<string[]> {
  const rows = await m.getRepository(ChecklistItem).find({ where: { nodeId }, order: { position: 'ASC', id: 'ASC' } });
  return rows.map((r) => r.title);
}

/** Replace a task's items with fresh, unticked ones. */
export async function replaceChecklist(m: EntityManager, nodeId: number, titles: string[]): Promise<void> {
  const repo = m.getRepository(ChecklistItem);
  await repo.delete({ nodeId });
  if (titles.length) await repo.insert(titles.map((title, i) => ({ nodeId, title, position: i + 1, done: false })));
}

/** Done/total per task, for the tasks that have items. */
export async function checklistCounts(m: EntityManager, nodeIds: number[]): Promise<Map<number, ChecklistCount>> {
  const out = new Map<number, ChecklistCount>();
  if (!nodeIds.length) return out;
  const rows: { nodeId: number; total: string; done: string }[] = await m
    .getRepository(ChecklistItem)
    .createQueryBuilder('i')
    .select('i.nodeId', 'nodeId')
    .addSelect('COUNT(*)', 'total')
    .addSelect('SUM(CASE WHEN i.done = 1 THEN 1 ELSE 0 END)', 'done')
    .where({ nodeId: In(nodeIds) })
    .groupBy('i.nodeId')
    .getRawMany();
  for (const r of rows) out.set(Number(r.nodeId), { done: Number(r.done), total: Number(r.total) });
  return out;
}

/** A new cycle unticks every item of these tasks. Returns the ids of the items that were ticked, by task. */
export async function untickChecklists(m: EntityManager, nodeIds: number[]): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>();
  if (!nodeIds.length) return out;
  const repo = m.getRepository(ChecklistItem);
  const ticked = await repo.find({ where: { nodeId: In(nodeIds), done: true }, select: { id: true, nodeId: true } });
  for (const { id, nodeId } of ticked) out.set(nodeId, [...(out.get(nodeId) ?? []), id]);
  if (ticked.length) await repo.update({ id: In(ticked.map((r) => r.id)) }, { done: false, doneAt: null });
  return out;
}
