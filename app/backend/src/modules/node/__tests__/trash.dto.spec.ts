import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { TrashQueryDto, trashCursor } from '../dto/trash.dto';

const query = (q: Record<string, string>) => plainToInstance(TrashQueryDto, q);

describe('TrashQueryDto', () => {
  it('takes nothing (the newest entries) or a whole cursor', () => {
    const first = query({});
    expect(validateSync(first)).toEqual([]);
    expect(trashCursor(first)).toBeUndefined();

    const next = query({ before: '2026-12-01T10:00:00.123Z', beforeId: '7' });
    expect(validateSync(next)).toEqual([]);
    expect(trashCursor(next)).toEqual({ deletedAt: new Date('2026-12-01T10:00:00.123Z'), id: 7 });
  });

  it.each<Record<string, string>>([
    { beforeId: '7' },
    { before: '2026-12-01T10:00:00Z' },
    { before: 'x', beforeId: '7' },
  ])('refuses %j', (q: Record<string, string>) => {
    expect(validateSync(query(q))).not.toEqual([]);
  });
});
