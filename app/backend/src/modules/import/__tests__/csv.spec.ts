import { csvRecords, parseCsv } from '../csv';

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
