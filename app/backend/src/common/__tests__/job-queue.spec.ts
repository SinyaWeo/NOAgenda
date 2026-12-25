import type { Logger } from '@nestjs/common';
import { JobQueue, type Load } from '../job-queue';
import { asMock } from './test-utils';

const flush = () => new Promise((r) => setImmediate(r));

function build(limits: Partial<ConstructorParameters<typeof JobQueue>[2]> = {}) {
  const logger = { warn: jest.fn() };
  const jobs = new JobQueue(asMock<Logger>(logger), 'Test', {
    concurrency: 4,
    perOwner: 2,
    maxQueued: 100,
    maxQueuedPerOwner: 10,
    trouble: 1,
    maxBytes: 1e6,
    maxBytesPerOwner: 1e6,
    ...limits,
  });
  const queue = {
    /** Whether it was taken. */
    push: (owner: string, run: () => Promise<void>, load: Load = { bytes: 1 }, dropped = jest.fn()) => {
      jobs.push(owner, { run, load, dropped });
      return dropped.mock.calls.length === 0;
    },
    get size() {
      return jobs.size;
    },
  };
  const started: string[] = [];
  const finish: (() => void)[] = [];
  /** A job that runs until `finish` is called for it. */
  const slow = (label: string) => () => {
    started.push(label);
    return new Promise<void>((resolve) => finish.push(resolve));
  };
  return { jobs, queue, logger, started, finish, slow };
}

describe('JobQueue', () => {
  it("one owner's slow jobs leave room for others", () => {
    const { queue, started, slow } = build();
    for (let i = 0; i < 10; i++) queue.push('ben', slow(`ben${i}`));
    queue.push('ann', slow('ann0'));
    expect(started).toEqual(['ben0', 'ben1', 'ann0']);
  });

  it('a full backlog of one owner drops only their jobs', () => {
    const { queue, logger, slow } = build();
    const taken = Array.from({ length: 20 }, () => queue.push('ben', slow('b')));
    expect(taken.filter(Boolean)).toHaveLength(12); // 2 running, 10 waiting
    expect(queue.push('ann', slow('a'))).toBe(true);
  });

  it('owners take turns, each in the order their jobs came', async () => {
    const { queue, started, finish, slow } = build({ concurrency: 1 });
    for (const job of ['ben0', 'ben1', 'ben2']) queue.push('ben', slow(job));
    for (const job of ['ann0', 'ann1']) queue.push('ann', slow(job));
    for (let i = 0; i < 5; i++) {
      finish[i]();
      await flush();
    }
    expect(started).toEqual(['ben0', 'ben1', 'ann0', 'ben2', 'ann1']);
    expect(queue.size).toBe(0);
  });

  it('bounds the whole backlog, and a failing job frees its slot', async () => {
    const { queue, logger, slow } = build({ concurrency: 1, maxQueued: 1 });
    queue.push('a', () => Promise.reject(new Error('boom')));
    expect(queue.push('b', slow('b'))).toBe(true);
    expect(queue.push('c', slow('c'))).toBe(false);
    await flush();
    expect(logger.warn).toHaveBeenCalledWith('Test job failed: boom');
    expect(queue.push('c', slow('c'))).toBe(true);
  });

  describe('memory', () => {
    const limits = { concurrency: 1, maxBytes: 100_000, maxBytesPerOwner: 50_000 };

    it('drops what does not fit, for one owner and in all', () => {
      const { queue, slow } = build(limits);
      const big = () => ({ bytes: 20_000 });
      expect([1, 2, 3].map(() => queue.push('ben', slow('b'), big()))).toEqual([true, true, false]);
      expect([1, 2, 3].map(() => queue.push('ann', slow('a'), big()))).toEqual([true, true, false]);
      expect(queue.push('eve', slow('e'), big())).toBe(true); // 84,000 are taken: in place of one of theirs
      expect(queue.push('eve', slow('e'), big())).toBe(false);
      expect(queue.push('eve', slow('e'), { bytes: 10 })).toBe(true);
    });

    it('counts a text several jobs share once', () => {
      const { jobs, queue, slow } = build(limits);
      const text = { bytes: 40_000 };
      expect([1, 2, 3, 4].every(() => queue.push('ben', slow('b'), text))).toBe(true);
      expect(jobs.bytes).toBe(44_000);
    });

    it('gives the room back when a job is done, and keeps it while one waits to be tried again', async () => {
      jest.useFakeTimers({ doNotFake: ['setImmediate'] });
      try {
        const { jobs, queue, finish, slow } = build(limits);
        const text = { bytes: 40_000 };
        const dropped = jest.fn();
        queue.push('ben', slow('first'), text);
        jobs.pushLater('ben', { run: slow('again'), load: text, dropped }, 5000);
        finish[0]();
        await flush();
        expect([jobs.size, jobs.bytes]).toEqual([0, 41_000]);
        expect(queue.push('ben', slow('other'), { bytes: 20_000 })).toBe(false);
        await jest.advanceTimersByTimeAsync(5000);
        expect(dropped).not.toHaveBeenCalled();
        finish[1]();
        await flush();
        expect([jobs.size, jobs.bytes]).toEqual([0, 0]);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  it('makes room for others by dropping jobs of owners with trouble, also those waiting to be tried again', async () => {
    const { jobs, queue, started, finish, slow } = build({
      concurrency: 1,
      maxBytes: 65_000,
      maxBytesPerOwner: 50_000,
    });
    const lost = jest.fn();
    const big = () => ({ bytes: 20_000 });
    queue.push('ben', slow('ben0'), big());
    queue.push('ben', slow('ben1'), big(), lost);
    jobs.pushLater('cy', { run: slow('cy'), load: big(), dropped: lost }, 60_000);
    jobs.setTrouble('ben', 1, true);
    jobs.setTrouble('cy', 1, true);
    expect(queue.push('ann', slow('ann1'), big())).toBe(true);
    expect(queue.push('ann', slow('ann2'), big())).toBe(true);
    expect(lost).toHaveBeenCalledTimes(2);
    expect(queue.push('ben', slow('ben2'), big())).toBe(false); // but not for one who has no less than the others
    for (let i = 0; i < 3; i++) {
      finish[i]();
      await flush();
    }
    expect(started).toEqual(['ben0', 'ann1', 'ann2']);
    expect([jobs.size, jobs.bytes]).toEqual([0, 0]);
  });

  it('a few owners who keep much do not fill it for everybody else', () => {
    const { queue, slow } = build({ concurrency: 1, maxQueued: 1000, maxBytes: 200_000, maxBytesPerOwner: 150_000 });
    const lost = jest.fn();
    const fill = (owner: string, n: number, dropped = jest.fn()) =>
      Array.from({ length: n }, () => queue.push(owner, slow(owner), { bytes: 10_000 }, dropped)).filter(Boolean)
        .length;
    fill('ben', 10, lost);
    fill('cy', 10, lost);
    expect(fill('ann', 3)).toBe(3);
    expect(lost.mock.calls.length).toBeGreaterThan(0);
    expect(fill('ann', 100)).toBeLessThan(10); // up to an equal share, not more
  });

  it('among owners with trouble the one who keeps the most gives way', () => {
    const { jobs, queue, slow } = build({ concurrency: 1, maxBytes: 100_000, maxBytesPerOwner: 90_000 });
    const lost = jest.fn();
    for (const owner of ['ben', 'new']) jobs.setTrouble(owner, 1, true);
    for (let i = 0; i < 4; i++) queue.push('ben', slow('ben'), { bytes: 20_000 }, lost);
    const taken = [1, 2, 3, 4].map(() => queue.push('new', slow('new'), { bytes: 20_000 }));
    expect(taken).toEqual([true, true, false, false]);
    expect(lost).toHaveBeenCalledTimes(2);
  });

  it('owners with trouble share a few slots, until it is fast again', async () => {
    const { jobs, queue, started, finish, slow } = build({ concurrency: 3 });
    for (const owner of ['ben', 'cy']) {
      jobs.setTrouble(owner, 1, true);
      jobs.setTrouble(owner, 2, true);
      for (let i = 0; i < 3; i++) queue.push(owner, slow(owner));
    }
    queue.push('ann', slow('ann'));
    expect(started).toEqual(['ben', 'ann']);
    jobs.setTrouble('cy', 1, false); // the other one still is slow
    finish[1]();
    await flush();
    expect(started).toEqual(['ben', 'ann']);
    jobs.setTrouble('cy', 2, false);
    finish[0]();
    await flush();
    expect(started).toEqual(['ben', 'ann', 'ben', 'cy', 'cy']);
  });

  it('forgets trouble that is not reported again: the endpoint may be gone', async () => {
    jest.useFakeTimers();
    try {
      const { jobs, queue, started, slow } = build({ concurrency: 3, perOwner: 3 });
      jobs.setTrouble('ben', 'a deleted webhook', true);
      for (let i = 0; i < 2; i++) queue.push('ben', slow('ben'));
      expect(started).toHaveLength(1);
      await jest.advanceTimersByTimeAsync(9 * 60_000);
      jobs.setTrouble('ben', 'another one', true);
      await jest.advanceTimersByTimeAsync(2 * 60_000);
      queue.push('ben', slow('ben'));
      expect(started).toHaveLength(1); // the other one still counts
      await jest.advanceTimersByTimeAsync(9 * 60_000);
      queue.push('ben', slow('ben'));
      expect(started).toHaveLength(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('writes one line a minute about dropped jobs, with their number', async () => {
    jest.useFakeTimers();
    try {
      const { queue, logger, slow } = build({ concurrency: 1, maxQueued: 1 });
      for (let i = 0; i < 12; i++) queue.push('ben', slow('b')); // one runs, one waits
      expect(logger.warn.mock.calls).toEqual([['Test queue is full: dropping a job (ben)']]);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(logger.warn).toHaveBeenLastCalledWith('Test queue is full: dropped 9 more job(s) (ben)');
      queue.push('ben', slow('b'));
      await jest.advanceTimersByTimeAsync(60_000);
      expect(logger.warn).toHaveBeenCalledTimes(3); // nothing more to add this time
    } finally {
      jest.useRealTimers();
    }
  });
});
