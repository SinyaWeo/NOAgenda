import { formatLocalDate, parseLocalDate } from '../mcp-dates';

const PRAGUE = 'Europe/Prague';

describe('MCP dates', () => {
  it('a whole day is the same day in every zone', () => {
    for (const zone of [PRAGUE, 'Pacific/Auckland', 'Pacific/Honolulu']) {
      expect(parseLocalDate('2030-07-01', zone)).toEqual({ iso: '2030-07-01T12:00:00.000Z', hasTime: false });
      expect(formatLocalDate('2030-07-01T12:00:00.000Z', false, zone)).toBe('2030-07-01');
    }
  });
  it('a time is read in the user’s zone', () => {
    expect(parseLocalDate('2030-07-01T09:30', PRAGUE)).toEqual({ iso: '2030-07-01T07:30:00.000Z', hasTime: true });
  });
  it('a whole day bounds a search from its start to its end', () => {
    expect(parseLocalDate('2030-07-01', PRAGUE, 'start')?.iso).toBe('2030-06-30T22:00:00.000Z');
    expect(parseLocalDate('2030-07-01', PRAGUE, 'end')?.iso).toBe('2030-07-01T21:59:59.999Z');
    expect(parseLocalDate('2030-07-01T09:30', PRAGUE, 'end')?.iso).toBe('2030-07-01T07:30:00.000Z');
  });
  it.each(['2030-02-30', '2030-13-01', '2030-7-1', 'tomorrow', '2030-07-01T24:00', '2030-07-01T10:00Z'])(
    'refuses %s',
    (text) => expect(parseLocalDate(text, PRAGUE)).toBeNull(),
  );
  it('formats what it parses', () => {
    for (const text of ['2030-07-01', '2030-12-24T18:05']) {
      const at = parseLocalDate(text, PRAGUE);
      expect(formatLocalDate(at?.iso, at?.hasTime, PRAGUE)).toBe(text);
    }
    expect(formatLocalDate(null, true, PRAGUE)).toBeNull();
  });
});
