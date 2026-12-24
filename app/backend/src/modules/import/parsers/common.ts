import { BadRequestException } from '@nestjs/common';
import { NodeStatus } from '../../node/node.entity';
import { normalizeKey } from '../csv';
import { IMPORT_TOO_LARGE, IMPORT_UNREADABLE, MAX_IMPORT_NODES, MAX_JSON_VALUES } from '../import.types';

/** The status a board column stands for, guessed from its name (English and Czech). */
export function statusFromName(name: string): NodeStatus {
  const n = normalizeKey(name);
  // "Not done", "To be completed", "Není hotovo" say the opposite of the word in them.
  if (/\b(not|never|to be|isn'?t|neni|ne|nebylo)\b/.test(n)) return NodeStatus.OPEN;
  if (/\b(done|complete|completed|finished|closed|hotovo|dokonceno|hotove|uzavreno|splneno)\b/.test(n))
    return NodeStatus.DONE;
  if (/\b(doing|in progress|progress|wip|working|ongoing|rozpracovano|rozpracovane|probiha|v reseni|delam)\b/.test(n))
    return NodeStatus.IN_PROGRESS;
  return NodeStatus.OPEN;
}

/** Refuse a file with more items than an import may create, before anything is built from them. */
export function assertItemCount(count: number): void {
  if (count > MAX_IMPORT_NODES) throw new BadRequestException(IMPORT_TOO_LARGE);
}

/** Refuse JSON with more than MAX_JSON_VALUES objects and lists, before it is parsed. */
export function assertJsonSize(content: string): void {
  let count = 0;
  for (let i = 0; i < content.length; i++) {
    const ch = content.charCodeAt(i);
    if ((ch === 0x7b || ch === 0x5b) && ++count > MAX_JSON_VALUES) throw new BadRequestException(IMPORT_TOO_LARGE);
  }
}

/** JSON or a 400 that says the file is not a supported export. */
export function parseJson(content: string): unknown {
  assertJsonSize(content);
  try {
    return JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch {
    throw new BadRequestException(IMPORT_UNREADABLE);
  }
}

export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * Hang items under their parents, in time linear in their number (an export is untrusted: no recursion, no
 * repeated walks). `parentOf` gives an item's parent id. An item stays at the top when its parent is not among
 * the items, or when hanging it would close a cycle of parents: of each cycle, the member listed last stays at
 * the top, so the result is always a tree and every item appears exactly once. Returns the top items in order;
 * `attach` is called for every other item, in order.
 */
export function nestByParent<T>(
  items: ReadonlyMap<number, T>,
  parentOf: (id: number) => number | null | undefined,
  attach: (parent: T, child: T) => void,
): T[] {
  const parent = (id: number): number | null => {
    const p = parentOf(id);
    return p != null && items.has(p) ? p : null;
  };
  const position = new Map<number, number>();
  for (const id of items.keys()) position.set(id, position.size);
  const later = (a: number, b: number) => ((position.get(b) ?? 0) > (position.get(a) ?? 0) ? b : a);

  // Follow each chain of parents up once: 'walking' marks the chain being followed, 'done' a finished one.
  const state = new Map<number, 'walking' | 'done'>();
  const cut = new Set<number>();
  for (const start of items.keys()) {
    const chain: number[] = [];
    let id = start as number | null;
    while (id !== null && !state.has(id)) {
      state.set(id, 'walking');
      chain.push(id);
      id = parent(id);
    }
    // Back on the chain being followed: from `id` to the chain's end is a cycle.
    if (id !== null && state.get(id) === 'walking') cut.add(chain.slice(chain.indexOf(id)).reduce(later));
    for (const c of chain) state.set(c, 'done');
  }

  const top: T[] = [];
  for (const [id, item] of items) {
    const p = parent(id);
    const above = p === null || cut.has(id) ? undefined : items.get(p);
    if (above === undefined) top.push(item);
    else attach(above, item);
  }
  return top;
}
