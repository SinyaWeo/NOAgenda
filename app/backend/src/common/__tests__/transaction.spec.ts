import { QueryFailedError } from 'typeorm';
import { asMock } from './test-utils';
import { inTransaction } from '../transaction';

const failure = (code: string) => new QueryFailedError('UPDATE x', [], Object.assign(new Error(code), { code }));
const source = () => ({ transaction: jest.fn(async (_level: string, fn: (m: object) => unknown) => fn({})) });

describe('inTransaction', () => {
  it('runs the work again after a deadlock, and returns what it gave in the end', async () => {
    const s = source();
    const work = jest.fn(async () => 'done');
    work.mockRejectedValueOnce(failure('ER_LOCK_DEADLOCK')).mockRejectedValueOnce(failure('ER_CHECKREAD'));
    await expect(inTransaction(asMock(s), work)).resolves.toBe('done');
    expect(work).toHaveBeenCalledTimes(3);
    expect(s.transaction).toHaveBeenCalledWith('READ COMMITTED', work);
  });

  it('does not repeat any other error', async () => {
    for (const err of [failure('ER_DUP_ENTRY'), new Error('no')]) {
      const work = jest.fn(async () => Promise.reject(err));
      await expect(inTransaction(asMock(source()), work)).rejects.toBe(err);
      expect(work).toHaveBeenCalledTimes(1);
    }
  });

  it('gives up in the end', async () => {
    const work = jest.fn(async () => Promise.reject(failure('ER_LOCK_DEADLOCK')));
    await expect(inTransaction(asMock(source()), work)).rejects.toBeInstanceOf(QueryFailedError);
    expect(work).toHaveBeenCalledTimes(6);
  });
});
