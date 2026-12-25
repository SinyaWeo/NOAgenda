import type { Logger } from '@nestjs/common';
import { pause, track } from './background';

export interface JobQueueLimits {
  /** Jobs running at once, those of one owner, and those of all owners with trouble (`setTrouble`). */
  concurrency: number;
  perOwner: number;
  trouble: number;
  /** Jobs waiting in all, and those of one owner; more are dropped. */
  maxQueued: number;
  maxQueuedPerOwner: number;
  /** Memory the jobs may keep (`Load`), in all and for one owner; what does not fit is dropped. */
  maxBytes: number;
  maxBytesPerOwner: number;
}

/** What a job keeps in memory. Jobs that share the same text pass the same object, which is then counted once. */
export interface Load {
  readonly bytes: number;
}

export interface Job {
  run: () => Promise<void>;
  load: Load;
  /** Runs instead of `run` when there is no room for it. */
  dropped: () => void;
}

/** The job itself, besides its text. */
const JOB_BYTES = 1000;
/** How long after it was last slow or failing an endpoint keeps its owner among those with trouble: it may be gone. */
const TROUBLE_MS = 10 * 60_000;
/** Dropped jobs of an owner are logged at most this often. */
const DROP_LOG_MS = 60_000;

/** How many jobs hold each load, and what that comes to. */
class Held {
  bytes = 0;
  private readonly loads = new Map<Load, number>();

  /** What it would come to with one more job. */
  with(load: Load): number {
    return this.bytes + JOB_BYTES + (this.loads.has(load) ? 0 : load.bytes);
  }

  add(load: Load): void {
    this.bytes = this.with(load);
    this.loads.set(load, (this.loads.get(load) ?? 0) + 1);
  }

  remove(load: Load): void {
    const left = (this.loads.get(load) ?? 1) - 1;
    if (left) this.loads.set(load, left);
    else this.loads.delete(load);
    this.bytes -= JOB_BYTES + (left ? 0 : load.bytes);
  }

  get empty(): boolean {
    return this.loads.size === 0;
  }
}

/**
 * Background jobs with bounded concurrency and a bounded backlog (outgoing deliveries), in number and in memory: a
 * slow or broken endpoint can neither pile up unlimited work nor hold the request that caused it. Every job has an
 * owner, and owners take turns: one person's slow endpoints use only their share and never keep others waiting, and
 * those of many people share a few slots and are the first to be dropped.
 */
export class JobQueue {
  /** Waiting jobs per owner; the Map's order is whose turn is next. */
  private readonly waiting = new Map<string, Job[]>();
  /** Jobs that wait to be tried again. */
  private readonly later = new Map<string, Set<Job>>();
  private readonly running = new Map<string, number>();
  private queued = 0;
  /** Ends the note that this queue has work (`track`), while it has. */
  private idle?: () => void;
  private active = 0;
  /** What waiting and running jobs keep in memory, those that wait to be tried again included. */
  private readonly held = new Held();
  private readonly heldBy = new Map<string, Held>();
  /** What is slow or failing at each owner, and until when that counts. */
  private readonly trouble = new Map<string, Map<unknown, number>>();
  /** Jobs dropped since the last line in the log, per owner. */
  private readonly dropped = new Map<string, number>();

  constructor(
    private readonly logger: Logger,
    private readonly name: string,
    private readonly limits: JobQueueLimits,
  ) {}

  /**
   * Queue a job of `owner`. When there is no room, jobs of owners with trouble go first (`setTrouble`), so that nobody
   * else loses anything because of them; then those of whoever keeps more than this one; else it is dropped itself.
   */
  push(owner: string, job: Job): void {
    const own = this.waiting.get(owner) ?? [];
    const { maxQueuedPerOwner, maxBytesPerOwner } = this.limits;
    const fits =
      own.length < maxQueuedPerOwner &&
      (this.heldBy.get(owner) ?? new Held()).with(job.load) <= maxBytesPerOwner &&
      this.makeRoom(owner, job.load);
    if (!fits) {
      this.drop(owner, job);
      return;
    }
    if (!this.idle) void track(new Promise<void>((resolve) => (this.idle = resolve)));
    this.hold(owner, job.load);
    own.push(job);
    this.queued++;
    this.waiting.set(owner, own);
    this.pump();
  }

  /**
   * Queue a job after `ms`, without keeping a slot meanwhile (a retry); at once when the server is stopping. Its load
   * counts all the time.
   */
  pushLater(owner: string, job: Job, ms: number): void {
    const own = this.later.get(owner) ?? new Set();
    own.add(job);
    this.later.set(owner, own);
    this.hold(owner, job.load);
    void track(
      pause(ms).then(() => {
        if (!this.forgetLater(owner, job)) return; // dropped meanwhile
        this.release(owner, job.load);
        this.push(owner, job);
      }),
    );
  }

  /**
   * Note that `what` of this owner (an endpoint) is slow or failing, or that it is fine again. Without a new failure it is
   * forgotten after a while (`TROUBLE_MS`): one that was deleted or switched off never says that it is fine.
   */
  setTrouble(owner: string, what: unknown, trouble: boolean): void {
    const own = this.trouble.get(owner) ?? new Map<unknown, number>();
    if (trouble) own.set(what, Date.now() + TROUBLE_MS);
    else own.delete(what);
    if (own.size) this.trouble.set(owner, own);
    else this.trouble.delete(owner);
  }

  private hasTrouble(owner: string): boolean {
    const own = this.trouble.get(owner);
    if (!own) return false;
    for (const [what, until] of own) if (until <= Date.now()) own.delete(what);
    if (!own.size) this.trouble.delete(owner);
    return own.size > 0;
  }

  /** Jobs waiting or running (for tests). */
  get size(): number {
    return this.queued + this.active;
  }

  /** Memory kept by the jobs (for tests). */
  get bytes(): number {
    return this.held.bytes;
  }

  /**
   * Whether one more job fits in all, if need be in place of those of owners with trouble (for one of them only in place
   * of one who keeps more), or of anybody who keeps more than this owner: a few with much must not fill it for all.
   */
  private makeRoom(owner: string, load: Load): boolean {
    const fits = () => this.queued < this.limits.maxQueued && this.held.with(load) <= this.limits.maxBytes;
    const trouble = this.hasTrouble(owner);
    const mine = () => (this.heldBy.get(owner)?.bytes ?? 0) + load.bytes + JOB_BYTES;
    while (!fits()) {
      const troubled = [...this.trouble.keys()].filter((o) => this.hasTrouble(o));
      if (this.giveUpOne(troubled, trouble ? mine() : 0)) continue;
      if (trouble || !this.giveUpOne(this.heldBy.keys(), mine())) return false;
    }
    return true;
  }

  /** Drop the newest waiting job of the one of `owners` who keeps the most, if that is more than `least`. */
  private giveUpOne(owners: Iterable<string>, least: number): boolean {
    let most: string | undefined;
    for (const owner of owners) {
      if (!this.waiting.has(owner) && !this.later.has(owner)) continue;
      if (most === undefined || (this.heldBy.get(owner)?.bytes ?? 0) > (this.heldBy.get(most)?.bytes ?? 0))
        most = owner;
    }
    if (most === undefined || (this.heldBy.get(most)?.bytes ?? 0) <= least) return false;
    const own = this.waiting.get(most);
    let job = own?.pop();
    if (job) {
      this.queued--;
      if (!own?.length) this.waiting.delete(most);
    } else {
      job = [...(this.later.get(most) ?? [])].at(-1);
      if (!job) return false;
      this.forgetLater(most, job);
    }
    this.release(most, job.load);
    this.drop(most, job);
    return true;
  }

  private forgetLater(owner: string, job: Job): boolean {
    const own = this.later.get(owner);
    const was = own?.delete(job) ?? false;
    if (own && !own.size) this.later.delete(owner);
    return was;
  }

  private drop(owner: string, job: Job): void {
    this.noteDropped(owner);
    job.dropped();
  }

  private hold(owner: string, load: Load): void {
    const own = this.heldBy.get(owner) ?? new Held();
    own.add(load);
    this.heldBy.set(owner, own);
    this.held.add(load);
  }

  private release(owner: string, load: Load): void {
    this.held.remove(load);
    const own = this.heldBy.get(owner);
    own?.remove(load);
    if (own?.empty) this.heldBy.delete(owner);
  }

  /** The first one is logged at once, the others of that minute together at its end. */
  private noteDropped(owner: string): void {
    const before = this.dropped.get(owner);
    if (before !== undefined) {
      this.dropped.set(owner, before + 1);
      return;
    }
    this.dropped.set(owner, 0);
    this.logger.warn(`${this.name} queue is full: dropping a job (${owner})`);
    void pause(DROP_LOG_MS).then(() => {
      const more = this.dropped.get(owner);
      this.dropped.delete(owner);
      if (more) this.logger.warn(`${this.name} queue is full: dropped ${more} more job(s) (${owner})`);
    });
  }

  private pump() {
    while (this.active < this.limits.concurrency) {
      const owner = this.nextOwner();
      if (owner === undefined) return;
      void this.run(owner, this.take(owner));
    }
  }

  /** The first owner in line who has a free slot. */
  private nextOwner(): string | undefined {
    let troubled = 0;
    for (const [owner, n] of this.running) if (this.hasTrouble(owner)) troubled += n;
    for (const owner of this.waiting.keys()) {
      if ((this.running.get(owner) ?? 0) >= this.limits.perOwner) continue;
      if (troubled >= this.limits.trouble && this.hasTrouble(owner)) continue;
      return owner;
    }
    return undefined;
  }

  /** The owner's oldest job; the owner goes to the end of the line. */
  private take(owner: string): Job {
    const own = this.waiting.get(owner) as Job[];
    const next = own.shift() as Job;
    this.queued--;
    this.waiting.delete(owner);
    if (own.length) this.waiting.set(owner, own);
    return next;
  }

  private async run(owner: string, { run, load }: Job): Promise<void> {
    this.active++;
    this.running.set(owner, (this.running.get(owner) ?? 0) + 1);
    try {
      await run();
    } catch (err) {
      this.logger.warn(`${this.name} job failed: ${(err as Error).message}`);
    }
    this.release(owner, load);
    this.active--;
    const left = (this.running.get(owner) ?? 1) - 1;
    if (left > 0) this.running.set(owner, left);
    else this.running.delete(owner);
    this.pump();
    if (!this.size) {
      this.idle?.();
      this.idle = undefined;
    }
  }
}
