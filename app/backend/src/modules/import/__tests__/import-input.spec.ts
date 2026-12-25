import { BadRequestException } from '@nestjs/common';
import { MAX_JSON_VALUES } from '../import.types';
import { decodeImport, detectSource } from '../import-input';

describe('decodeImport', () => {
  it('reads UTF-8 (with or without a BOM) as UTF-8', () => {
    expect(decodeImport(Buffer.from('název\nÚklid', 'utf8'))).toEqual({ content: 'název\nÚklid', encoding: 'utf-8' });
    expect(decodeImport(Buffer.from('\uFEFFtitle\nx', 'utf8')).content).toBe('title\nx');
  });

  it('reads a file that is not valid UTF-8 as Windows-1250 (Czech Excel)', () => {
    // "Název;Termín\nÚklid;5.12.2026" as Windows-1250 bytes.
    const bytes = Buffer.from([
      0x4e, 0xe1, 0x7a, 0x65, 0x76, 0x3b, 0x54, 0x65, 0x72, 0x6d, 0xed, 0x6e, 0x0a, 0xda, 0x6b, 0x6c, 0x69, 0x64, 0x3b,
      0x35, 0x2e, 0x31, 0x32, 0x2e, 0x32, 0x30, 0x32, 0x36,
    ]);
    expect(decodeImport(bytes)).toEqual({ content: 'Název;Termín\nÚklid;5.12.2026', encoding: 'windows-1250' });
  });

  it('reads UTF-16 with a byte order mark (Excel, "Unicode text"), either way round', () => {
    const le = Buffer.from('\uFEFFNázev\tTermín', 'utf16le');
    expect(decodeImport(le)).toEqual({ content: 'Název\tTermín', encoding: 'utf-16' });
    expect(decodeImport(Buffer.from(le).swap16())).toEqual({ content: 'Název\tTermín', encoding: 'utf-16' });
    expect(() => decodeImport(le.subarray(2))).toThrow(BadRequestException);
  });

  it('refuses empty and binary files', () => {
    expect(() => decodeImport(Buffer.from('  \n'))).toThrow(BadRequestException);
    expect(() => decodeImport(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))).toThrow(BadRequestException);
  });
});

describe('detectSource', () => {
  it('recognises each export by its structure', () => {
    expect(detectSource('{"name":"B","lists":[],"cards":[]}')).toBe('trello');
    expect(detectSource('[{"id":1,"title":"P","tasks":[]}]')).toBe('vikunja');
    expect(detectSource('{"projects":[{"title":"P","parent_project_id":0}]}')).toBe('vikunja');
    expect(detectSource('TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT\ntask,x,,1,1')).toBe('todoist');
    expect(detectSource('Název;Termín\nÚklid;5.12.2026')).toBe('csv');
    expect(detectSource('\n  title,due\nx,')).toBe('csv');
    expect(detectSource('sep=;\nNázev;Termín\nA;')).toBe('csv');
    expect(detectSource('Název\tTermín\nA\t')).toBe('csv');
  });

  it('a spreadsheet that only shares a column with Todoist stays a spreadsheet', () => {
    expect(detectSource('type,content\nbug,Fix it')).toBe('csv');
  });

  it('refuses JSON with too many objects or lists before parsing it', () => {
    const list = (n: number, item: string) => `[${Array(n).fill(item).join()}]`;
    expect(detectSource(list(MAX_JSON_VALUES - 1, '{}'))).toBeNull();
    expect(() => detectSource(list(MAX_JSON_VALUES, '{}'))).toThrow('too many items');
    expect(() => detectSource('['.repeat(MAX_JSON_VALUES + 1))).toThrow('too many items');
  });

  it('knows nothing else', () => {
    expect(detectSource('{"foo":1}')).toBeNull();
    expect(detectSource('[1,2,3]')).toBeNull();
    expect(detectSource('{broken json')).toBeNull();
    expect(detectSource('a,b\n1,2')).toBeNull();
  });
});
