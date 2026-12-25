import { BadRequestException } from '@nestjs/common';
import { IMPORT_TOO_LARGE, MAX_CSV_COLUMNS, MAX_CSV_ROWS } from './import.types';

/**
 * RFC 4180 CSV: quoted fields with doubled quotes and line breaks inside, CRLF or LF, a leading BOM
 * ignored. The delimiter is a comma, a semicolon (Czech Excel) or a tab (Excel's "Unicode text"), whichever the
 * header line has most of outside quotes, or the one a first line `sep=;` names. Blank lines are skipped. A quote opens a field only at its start: in
 * `Buy 5" pipe` it is just a character, and must not swallow the rows below.
 * With `limit`, reading stops after that many rows.
 * An export is untrusted: more than MAX_CSV_ROWS rows are refused, fields past MAX_CSV_COLUMNS ignored.
 */
export function parseCsv(content: string, limit = Infinity): string[][] {
  let text = content.replace(/^\uFEFF/, '');
  const named = /^\s*"?sep=([,;\t])"?[ ]*(?:\r\n|\n|\r)/i.exec(text);
  if (named) text = text.slice(named[0].length);
  const delimiter = named?.[1] ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  /** Only spaces so far in this field. */
  let blank = true;
  const endField = () => {
    if (row.length < MAX_CSV_COLUMNS) row.push(field);
    field = '';
    blank = true;
  };
  const endRow = () => {
    endField();
    if (row.some((f) => f.trim())) {
      if (rows.length > MAX_CSV_ROWS) throw new BadRequestException(IMPORT_TOO_LARGE);
      rows.push(row);
    }
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && blank) {
      quoted = true;
      blank = false;
      field = '';
    } else if (ch === delimiter) endField();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
      if (rows.length >= limit) return rows;
    } else {
      field += ch;
      if (ch !== ' ' && ch !== '\t') blank = false;
    }
  }
  endRow();
  return rows;
}

function detectDelimiter(text: string): string {
  // On a tie the earlier one wins.
  const counts = new Map([
    [',', 0],
    [';', 0],
    ['\t', 0],
  ]);
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  return [...counts].reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

/** Rows as objects keyed by the normalized header (lower case, no diacritics, single spaces). */
export function csvRecords(content: string): Record<string, string>[] {
  const [header, ...rows] = parseCsv(content);
  if (!header) return [];
  const keys = header.map(normalizeKey);
  return rows.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

export function normalizeKey(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[\s_-]+/g, ' ');
}
