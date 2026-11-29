import { BadRequestException } from '@nestjs/common';
import { NodeStatus } from '../../node/node.entity';
import { normalizeKey } from '../csv';
import { IMPORT_UNREADABLE } from '../import.types';

/** The status a board column stands for, guessed from its name (English and Czech). */
export function statusFromName(name: string): NodeStatus {
  const n = normalizeKey(name);
  if (/\b(done|complete|completed|finished|closed|hotovo|dokonceno|hotove|uzavreno|splneno)\b/.test(n))
    return NodeStatus.DONE;
  if (/\b(doing|in progress|progress|wip|working|ongoing|rozpracovano|rozpracovane|probiha|v reseni|delam)\b/.test(n))
    return NodeStatus.IN_PROGRESS;
  return NodeStatus.OPEN;
}

/** JSON or a 400 that says the file is not a supported export. */
export function parseJson(content: string): unknown {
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
