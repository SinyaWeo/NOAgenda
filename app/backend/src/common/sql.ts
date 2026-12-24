import type { EntityManager } from 'typeorm';

export type SqlParam = string | number | boolean | Date | null;

/** `?, ?, ?`: placeholders for an IN list. */
export const marks = (n: number): string => Array(n).fill('?').join(',');

/**
 * Lists for `IN (...)`, 100 at a time. From 200 values on MariaDB (`eq_range_index_dive_limit`) guesses how many rows an
 * index gives from its average, and then reads (and with FOR UPDATE locks) the whole table instead.
 */
export function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += 100) out.push(items.slice(i, i + 100));
  return out;
}

/** Runs raw SQL and returns the rows as `R` (name the columns you select, e.g. `q<{ id: number }>(...)`). */
export type SqlRunner = <R extends object = Record<string, unknown>>(sql: string, params?: SqlParam[]) => Promise<R[]>;

/** Wrap a manager/data source so raw queries come back typed instead of `any`. */
export function sqlRunner(source: Pick<EntityManager, 'query'>): SqlRunner {
  return <R extends object>(sql: string, params: SqlParam[] = []) => source.query<R[]>(sql, params);
}
