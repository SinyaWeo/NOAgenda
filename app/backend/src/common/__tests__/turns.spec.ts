import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { EventEmitter } from 'events';
import { of, throwError } from 'rxjs';
import { asMock } from './test-utils';
import { OneAtATimeInterceptor } from '../interceptors/one-at-a-time.interceptor';
import { Turns } from '../turns';

const tick = () => new Promise((r) => setImmediate(r));

describe('Turns', () => {
  it('runs work of one key in order, one at a time, and other keys beside it', async () => {
    const turns = new Turns<string>();
    const log: string[] = [];
    const work = (name: string) => async () => {
      log.push(`${name}+`);
      await tick();
      log.push(`${name}-`);
    };
    await Promise.all([turns.run('a', work('a1')), turns.run('a', work('a2')), turns.run('b', work('b1'))]);
    expect(log.filter((l) => l.startsWith('a'))).toEqual(['a1+', 'a1-', 'a2+', 'a2-']);
    expect(log.indexOf('b1+')).toBeLessThan(log.indexOf('a1-'));
  });

  it('goes on after a failure and forgets keys nobody waits for', async () => {
    const turns = new Turns<number>();
    await expect(turns.run(1, () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(await turns.run(1, async () => 'next')).toBe('next');
    await tick();
    expect((turns as unknown as { lines: Map<number, unknown> }).lines.size).toBe(0);
  });
});

describe('OneAtATimeInterceptor', () => {
  const interceptor = new OneAtATimeInterceptor();
  const request = (userId: number, handler: CallHandler['handle'] = () => of('x')) => {
    const res = Object.assign(new EventEmitter(), { closed: false });
    const context = asMock<ExecutionContext>({
      switchToHttp: () => ({ getRequest: () => ({ user: { userId } }), getResponse: () => res }),
    });
    const handle = jest.fn(handler);
    void interceptor.intercept(context, { handle }).then((o) => o.subscribe({ error: () => undefined }));
    return { handle, close: () => res.emit('close') };
  };

  it('starts the next request of a user only when the answer to the last is sent', async () => {
    const first = request(1);
    const second = request(1);
    const other = request(2);
    await tick();
    expect([first, second, other].map((r) => r.handle.mock.calls.length)).toEqual([1, 0, 1]);
    first.close();
    await tick();
    expect(second.handle).toHaveBeenCalledTimes(1);
    second.close();
    other.close();
  });

  it('a failed request does not hold up the next one, nor does a client that takes too long', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    const failing = request(3, () => throwError(() => new Error('no')));
    const slow = request(3);
    const last = request(3);
    await tick();
    failing.close();
    await tick();
    expect(slow.handle).toHaveBeenCalledTimes(1);
    expect(last.handle).not.toHaveBeenCalled();
    jest.advanceTimersByTime(10_000);
    await tick();
    expect(last.handle).toHaveBeenCalledTimes(1);
    last.close();
    jest.useRealTimers();
  });
});
