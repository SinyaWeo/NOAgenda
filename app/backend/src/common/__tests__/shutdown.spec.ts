import type { Logger } from '@nestjs/common';
import express from 'express';
import type { AddressInfo } from 'net';
import { finishBackground, pause, resetBackgroundForTests, track } from '../background';
import { JobQueue } from '../job-queue';
import { INTERNAL_HEADER, INTERNAL_KEY, RequestGate, RESTARTING } from '../shutdown';
import { asMock } from './test-utils';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
afterEach(resetBackgroundForTests);

describe('finishBackground', () => {
  it('waits for tracked work and for what that starts', async () => {
    const done: string[] = [];
    void track(
      sleep(30).then(() => {
        done.push('activity');
        setTimeout(() => void track(sleep(30).then(() => done.push('delivery'))), 5);
      }),
    );
    expect(await finishBackground(Date.now() + 2000)).toBe(0);
    expect(done).toEqual(['activity', 'delivery']);
  });

  it('ends at the deadline and says how much was left', async () => {
    void track(new Promise(() => undefined));
    const from = Date.now();
    expect(await finishBackground(from + 100)).toBe(1);
    expect(Date.now() - from).toBeLessThan(1000);
  });

  it('failed work does not count as left, and a wait before a retry ends at once', async () => {
    void track(Promise.reject(new Error('x'))).catch(() => undefined);
    void track(pause(60_000));
    expect(await finishBackground(Date.now() + 2000)).toBe(0);
  });

  it('empties a job queue, delayed retries included', async () => {
    const queue = new JobQueue(asMock<Logger>({ warn: jest.fn() }), 'Test', {
      concurrency: 1,
      perOwner: 1,
      maxQueued: 100,
      maxQueuedPerOwner: 100,
      trouble: 1,
      maxBytes: 1e6,
      maxBytesPerOwner: 1e6,
    });
    let ran = 0;
    const run = async () => {
      await sleep(2);
      ran++;
    };
    const job = { run, load: { bytes: 1 }, dropped: () => undefined };
    for (let i = 0; i < 20; i++) queue.push('a', job);
    queue.pushLater('a', job, 60_000);
    expect(await finishBackground(Date.now() + 3000)).toBe(0);
    expect(ran).toBe(21);
  });
});

describe('RequestGate', () => {
  it('finishes running requests, turns new ones away, and lets the app call itself', async () => {
    const gate = new RequestGate();
    const app = express();
    app.use(gate.middleware);
    app.get('/', async (_req, res) => {
      await sleep(150);
      res.send('done');
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    try {
      const running = fetch(url).then((r) => r.text());
      await sleep(50);
      const closed = gate.close(Date.now() + 3000);
      const refused = await fetch(url);
      expect([refused.status, ((await refused.json()) as { message: string }).message]).toEqual([503, RESTARTING]);
      expect((await fetch(url, { headers: { [INTERNAL_HEADER]: 'guess' } })).status).toBe(503);
      expect((await fetch(url, { headers: { [INTERNAL_HEADER]: INTERNAL_KEY } })).status).toBe(200);
      expect(await running).toBe('done');
      expect(await closed).toBe(0);
    } finally {
      server.close();
    }
  });
});
