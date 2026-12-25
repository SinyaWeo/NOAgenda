import { csvRecords, parseCsv } from '../csv';
import { MAX_CSV_COLUMNS, MAX_CSV_ROWS } from '../import.types';

describe('parseCsv', () => {
  it('reads quotes, doubled quotes, line breaks in fields, CRLF and a BOM', () => {
    const text = '\uFEFFa,b,c\r\n1,"two, ""2""","multi\nline"\r\n\r\n3,,\n';
    expect(parseCsv(text)).toEqual([
      ['a', 'b', 'c'],
      ['1', 'two, "2"', 'multi\nline'],
      ['3', '', ''],
    ]);
  });

  it('detects a semicolon delimiter (Czech Excel)', () => {
    expect(parseCsv('Název;Termín\n"Úkol; jeden";5.12.2026')).toEqual([
      ['Název', 'Termín'],
      ['Úkol; jeden', '5.12.2026'],
    ]);
  });

  it('keys records by the normalized header', () => {
    expect(csvRecords('Název úkolu,Due_Date\nx,2026-01-02')).toEqual([
      { 'nazev ukolu': 'x', 'due date': '2026-01-02' },
    ]);
  });
});

describe('CSV limits (an export is untrusted)', () => {
  it('ignores columns past the limit, in the header and in rows', () => {
    const wide = 'c,'.repeat(5000);
    const [header, row] = parseCsv(`title,${wide}\nx,${wide}`);
    expect(header).toHaveLength(MAX_CSV_COLUMNS);
    expect(row).toHaveLength(MAX_CSV_COLUMNS);
  });

  it('reads up to the row limit and refuses more; blank lines do not count', () => {
    expect(csvRecords('title\n' + 'x\n\n'.repeat(MAX_CSV_ROWS))).toHaveLength(MAX_CSV_ROWS);
    expect(() => parseCsv('title\n' + 'x\n'.repeat(MAX_CSV_ROWS + 1))).toThrow('too many items');
  });
});

describe('a quote inside a field', () => {
  it('is just a character and does not swallow the rows below', () => {
    expect(parseCsv('title,notes\nBuy 5" pipe,x\nSecond,y')).toEqual([
      ['title', 'notes'],
      ['Buy 5" pipe', 'x'],
      ['Second', 'y'],
    ]);
  });

  it('still opens a field after spaces', () => {
    expect(parseCsv('a, "b, c"\n')).toEqual([['a', 'b, c']]);
  });
});

describe('what Excel saves', () => {
  it('reads tabs, and commas inside a tab-separated file are text', () => {
    expect(parseCsv('title\tnotes\nA, b\tc')).toEqual([
      ['title', 'notes'],
      ['A, b', 'c'],
    ]);
  });

  it('a first line "sep=;" names the delimiter and is no row', () => {
    expect(parseCsv('sep=;\r\ntitle, or name;due\r\nA;b')).toEqual([
      ['title, or name', 'due'],
      ['A', 'b'],
    ]);
  });

  it('stops after the rows asked for', () => {
    expect(parseCsv('title,due\nA,b\nC,d', 1)).toEqual([['title', 'due']]);
  });
});
