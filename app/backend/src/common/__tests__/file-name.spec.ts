import { cleanFileName, repairFileName } from '../file-name';

const garbled = (name: string) => Buffer.from(name, 'utf8').toString('latin1');

describe('file names', () => {
  it('drops control characters and ones that turn the text around', () => {
    expect(cleanFileName('inv\u202egnp.exe')).toBe('invgnp.exe');
    expect(cleanFileName(' a\r\nb\u0000.txt ')).toBe('ab.txt');
    expect(cleanFileName('\u200b')).toBe('file');
    expect(cleanFileName('Příloha č. 1.pdf')).toBe('Příloha č. 1.pdf');
  });

  it.each(['Příloha č. 1.pdf', 'Müller.txt', '見積書.xlsx', '🎉.png'])('repairs %s', (name) => {
    expect(repairFileName(garbled(name))).toBe(name);
  });

  it.each(['plain.txt', 'Müller.txt', 'café.pdf', 'Příloha.pdf', '見積書.xlsx', '£5 – offer.doc'])(
    'leaves the correct name %s alone',
    (name) => expect(repairFileName(name)).toBeNull(),
  );
});
