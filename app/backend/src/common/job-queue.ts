import type { Logger } from '@nestjs/common';

export interface JobQueueLimits {
  /** Jobs running at once, and those of one owner. */
  concurrency: number;
  perOwner: number;
  /** Jobs waiting in all, and those of one owner; more are dropped. */
  maxQueued: number;
  maxQueuedPerOwner: number;
}

type Job = () => Promise<void>;

/**
 * Background jobs with bounded concurrency and a bounded backlog (outgoing deliveries): a slow or broken
 * endpoint can neither pile up unlimited work nor hold the request that caused it. Every job has an owner, and
 * owners take turns: one person's slow endpoints use only their share and never keep others waiting.
 */
export class JobQueue {
  /** Waiting jobs per owner; the Map's order is whose turn is next. */
  private readonly waiting = new Map<string, Job[]>();
  private readonly running = new Map<string, number>();
  private queued = 0;
  private active = 0;

  constructor(
    private readonly logger: Logger,
    private readonly name: string,
    private readonly limits: JobQueueLimits,
  ) {}

  /** Queue a job of `owner`; false when the backlog is full and it was dropped. */
  push(owner: string, job: Job): boolean {
    const own = this.waiting.get(owner) ?? [];
    if (this.queued >= this.limits.maxQueued || own.length >= this.limits.maxQueuedPerOwner) {
      this.logger.warn(`${this.name} queue is full: dropping a job (${owner})`);
      return false;
    }
    own.push(job);
    this.queued++;
    this.waiting.set(owner, own);
    this.pump();
    return true;
  }

  /** Jobs waiting or running (for tests). */
  get size(): number {
    return this.queued + this.active;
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
    for (const owner of this.waiting.keys()) if ((this.running.get(owner) ?? 0) < this.limits.perOwner) return owner;
    return undefined;
  }

  /** The owner's oldest job; the owner goes to the end of the line. */
  private take(owner: string): Job {
    const own = this.waiting.get(owner) as Job[];
    const job = own.shift() as Job;
    this.queued--;
    this.waiting.delete(owner);
    if (own.length) this.waiting.set(owner, own);
    return job;
  }

  private async run(owner: string, job: Job): Promise<void> {
    this.active++;
    this.running.set(owner, (this.running.get(owner) ?? 0) + 1);
    try {
      await job();
    } catch (err) {
      this.logger.warn(`${this.name} job failed: ${(err as Error).message}`);
    }
    this.active--;
    const left = (this.running.get(owner) ?? 1) - 1;
    if (left > 0) this.running.set(owner, left);
    else this.running.delete(owner);
    this.pump();
  }
}
