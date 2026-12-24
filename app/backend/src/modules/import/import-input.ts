import { BadRequestException } from '@nestjs/common';
import { parseCsv, normalizeKey } from './csv';
import { assertJsonSize } from './parsers/common';
import { hasTitleColumn } from './parsers/csv-generic';
import { IMPORT_UNREADABLE, type ImportSource } from './import.types';

export type ImportEncoding = 'utf-8' | 'windows-1250';

/**
 * The uploaded bytes as text. UTF-8 is tried strictly first; a file that is not valid UTF-8 is read as
 * Windows-1250, which is what Excel on Czech (and other Central European) Windows saves CSV in. Binary
 * files (with NUL bytes) and empty ones are refused.
 */
export function decodeImport(file: Buffer): { content: string; encoding: ImportEncoding } {
  let content: string;
  let encoding: ImportEncoding = 'utf-8';
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(file);
  } catch {
    content = new TextDecoder('windows-1250').decode(file);
    encoding = 'windows-1250';
  }
  content = content.replace(/^\uFEFF/, '');
  if (!content.trim() || content.includes('\u0000')) throw new BadRequestException(IMPORT_UNREADABLE);
  return { content, encoding };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Which export the file is, judged by its structure, or null when it is none of the known ones (the
 * chosen parser then reports the file as unreadable):
 * - Trello: a JSON object with `lists` and `cards` arrays;
 * - Vikunja: a JSON array of projects (or `{ projects: [...] }`) with `title` and `tasks` or `parent_project_id`;
 * - Todoist: a CSV whose header has TYPE, CONTENT and INDENT;
 * - spreadsheet: any other CSV with a title column.
 */
export function detectSource(content: string): ImportSource | null {
  const text = content.trimStart();
  if (text.startsWith('{') || text.startsWith('[')) {
    assertJsonSize(text);
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return null;
    }
    if (isObject(data) && Array.isArray(data.lists) && Array.isArray(data.cards)) return 'trello';
    const projects = Array.isArray(data) ? data : isObject(data) && Array.isArray(data.projects) ? data.projects : [];
    if (projects.some((p) => isObject(p) && 'title' in p && ('tasks' in p || 'parent_project_id' in p)))
      return 'vikunja';
    return null;
  }
  const header = (parseCsv(text.split(/\r?\n/, 1)[0] ?? '')[0] ?? []).map(normalizeKey);
  if (['type', 'content', 'indent'].every((k) => header.includes(k))) return 'todoist';
  return hasTitleColumn(header) ? 'csv' : null;
}
