/**
 * Work that goes on after its request was answered (activity, notifications, email, deliveries), so that stopping the
 * server can wait for it. Nothing here survives a crash: it is all in memory.
 */
const running = new Set<Promise<unknown>>();
const paused = new Set<() => void>();
let stopping = false;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Note work nobody waits for. A failure stays the business of whoever started it. */
export function track<T>(work: Promise<T>): Promise<T> {
  running.add(work);
  const done = () => void running.delete(work);
  work.then(done, done);
  return work;
}

/** Wait before trying something again. Ends at once when the server is stopping: then is the last chance. */
export function pause(ms: number): Promise<void> {
  if (stopping) return Promise.resolve();
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      paused.delete(end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    timer.unref();
    paused.add(end);
  });
}

export const isStopping = (): boolean => stopping;

/** Finish all tracked work, what it starts included, by `deadline` (ms since the epoch). Returns how much was left. */
export async function finishBackground(deadline: number): Promise<number> {
  stopping = true;
  for (const end of [...paused]) end();
  // Work may start more a moment later (a notification its delivery), so look again after a short quiet time.
  for (let quiet = 0; quiet < 3 && Date.now() < deadline;) {
    quiet = running.size ? 0 : quiet + 1;
    await Promise.race([sleep(running.size ? Math.max(1, Math.min(250, deadline - Date.now())) : 20), settled()]);
  }
  return running.size;
}

const settled = () => (running.size ? Promise.allSettled([...running]) : new Promise(() => undefined));

export function resetBackgroundForTests(): void {
  running.clear();
  paused.clear();
  stopping = false;
}
