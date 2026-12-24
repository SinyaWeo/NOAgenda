import type { Logger } from '@nestjs/common';
import { JobQueue } from '../job-queue';
import { asMock } from './test-utils';

const flush = () => new Promise((r) => setImmediate(r));

function build(limits: Partial<ConstructorParameters<typeof JobQueue>[2]> = {}) {
  const logger = { warn: jest.fn() };
  const queue = new JobQueue(asMock<Logger>(logger), 'Test', {
    concurrency: 4,
    perOwner: 2,
    maxQueued: 100,
    maxQueuedPerOwner: 10,
    ...limits,
  });
  const started: string[] = [];
  const finish: (() => void)[] = [];
  /** A job that runs until `finish` is called for it. */
  const slow = (label: string) => () => {
    started.push(label);
    return new Promise<void>((resolve) => finish.push(resolve));
  };
  return { queue, logger, started, finish, slow };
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
    expect(logger.warn).toHaveBeenCalledTimes(8);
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
});
