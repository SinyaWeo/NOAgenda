import { BadRequestException } from '@nestjs/common';
import { parseCsv, normalizeKey } from './csv';
import { assertJsonSize } from './parsers/common';
import { hasTitleColumn } from './parsers/csv-generic';
import { IMPORT_UNREADABLE, type ImportSource } from './import.types';

export type ImportEncoding = 'utf-8' | 'utf-16' | 'windows-1250';

/**
 * The uploaded bytes as text. A byte order mark says UTF-16 (Excel's "Unicode text"). Otherwise UTF-8 is tried strictly first; a file that is not valid UTF-8 is read as
 * Windows-1250, which is what Excel on Czech (and other Central European) Windows saves CSV in. Binary
 * files (with NUL bytes) and empty ones are refused.
 */
export function decodeImport(file: Buffer): { content: string; encoding: ImportEncoding } {
  let content: string;
  let encoding: ImportEncoding = 'utf-8';
  const utf16 = utf16Of(file);
  try {
    content = new TextDecoder(utf16 ?? 'utf-8', { fatal: true }).decode(file);
  } catch {
    content = new TextDecoder('windows-1250').decode(file);
    encoding = 'windows-1250';
  }
  if (utf16 && encoding === 'utf-8') encoding = 'utf-16';
  content = content.replace(/^\uFEFF/, '');
  if (!content.trim() || content.includes('\u0000')) throw new BadRequestException(IMPORT_UNREADABLE);
  return { content, encoding };
}

/** Told only by the byte order mark: without one, the NUL bytes make it a binary file. */
function utf16Of(file: Buffer): 'utf-16le' | 'utf-16be' | null {
  if (file[0] === 0xff && file[1] === 0xfe) return 'utf-16le';
  return file[0] === 0xfe && file[1] === 0xff ? 'utf-16be' : null;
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
  const header = (parseCsv(text, 1)[0] ?? []).map(normalizeKey);
  if (['type', 'content', 'indent'].every((k) => header.includes(k))) return 'todoist';
  return hasTitleColumn(header) ? 'csv' : null;
}
