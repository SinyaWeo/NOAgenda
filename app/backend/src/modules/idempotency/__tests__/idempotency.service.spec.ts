import { BadRequestException } from '@nestjs/common';
import { QueryFailedError, type Repository } from 'typeorm';
import { IdempotencyService } from '../idempotency.service';
import type { IdempotencyKey } from '../idempotency-key.entity';

type Row = Pick<IdempotencyKey, 'userId' | 'scope' | 'key' | 'resourceId'>;

/** In-memory stand-in for the keys table, with its unique (userId, scope, key) index. */
function memoryRepo() {
  const rows: Row[] = [];
  const match = (w: Partial<Row>) => (r: Row) => r.userId === w.userId && r.scope === w.scope && r.key === w.key;
  const repo = {
    insert: async (row: Row) => {
      if (rows.some(match(row))) {
        throw new QueryFailedError('INSERT', [], Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }));
      }
      rows.push({ ...row });
    },
    findOneBy: async (w: Partial<Row>) => rows.find(match(w)) ?? null,
    update: async (w: Partial<Row>, change: Partial<Row>) => {
      const row = rows.find(match(w));
      if (row) Object.assign(row, change);
    },
    delete: async (w: Partial<Row>) => {
      const i = rows.findIndex(match(w));
      if (i >= 0) rows.splice(i, 1);
    },
  };
  return { rows, repo: repo as unknown as Repository<IdempotencyKey> };
}

describe('IdempotencyService', () => {
  const KEY = '3f1c9a2e-0b7d-4c55-9d7e-8a6b5c4d3e2f';
  let rows: Row[];
  let service: IdempotencyService;
  let made: number;
  const create = async () => ({ id: ++made });
  const load = async (id: number) => ({ id, loaded: true });

  beforeEach(() => {
    const mem = memoryRepo();
    rows = mem.rows;
    service = new IdempotencyService(mem.repo);
    made = 100;
  });

  it('just creates without a key', async () => {
    expect(await service.once(1, 'task', undefined, create, (x) => x.id, load)).toEqual({ id: 101 });
    expect(rows).toHaveLength(0);
  });

  it('creates once and answers a repeat with the first result', async () => {
    const first = await service.once(1, 'task', KEY, create, (x) => x.id, load);
    const again = await service.once(1, 'task', KEY, create, (x) => x.id, load);
    expect(first).toEqual({ id: 101 });
    expect(again).toEqual({ id: 101, loaded: true });
    expect(made).toBe(101);
  });

  it('keeps keys apart per user and scope', async () => {
    await service.once(1, 'task', KEY, create, (x) => x.id, load);
    await service.once(2, 'task', KEY, create, (x) => x.id, load);
    await service.once(1, 'idea', KEY, create, (x) => x.id, load);
    expect(made).toBe(103);
  });

  it('frees the key when the creation fails, so a retry creates', async () => {
    const failing = async (): Promise<{ id: number }> => {
      throw new Error('boom');
    };
    await expect(service.once(1, 'task', KEY, failing, (x) => x.id, load)).rejects.toThrow('boom');
    expect(rows).toHaveLength(0);
    expect(await service.once(1, 'task', KEY, create, (x) => x.id, load)).toEqual({ id: 101 });
  });

  it('refuses a malformed key', async () => {
    await expect(service.once(1, 'task', 'bad key!', create, (x) => x.id, load)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
