import { sleep } from '../log.ts';

/** live = prices and resyncs, bulk = work a person is waiting for, background = the spike-history backfill. */
export type Priority = 'live' | 'bulk' | 'background';

/**
 * Sliding one-minute window with three priorities. Bulk work may never use the last `reserve` slots, so
 * live subscriptions are not starved. Background work also leaves room for bulk and yields while bulk waits.
 */
export class RateLimiter {
  private stamps: number[] = [];
  private pausedUntil = 0;
  private bulkWaiting = 0;
  readonly perMinute: number;
  readonly reserve: number;

  constructor(perMinute: number, reserve = 50) {
    this.perMinute = perMinute;
    this.reserve = Math.min(reserve, Math.floor(perMinute / 2));
  }

  pause(ms: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms);
  }

  async acquire(priority: Priority): Promise<void> {
    if (priority !== 'bulk') return this.wait(priority);
    this.bulkWaiting++;
    try {
      await this.wait(priority);
    } finally {
      this.bulkWaiting--;
    }
  }

  private async wait(priority: Priority): Promise<void> {
    const bulk = this.perMinute - this.reserve;
    const cap = priority === 'live' ? this.perMinute : priority === 'bulk' ? bulk : Math.ceil(bulk * 0.7);
    for (;;) {
      const now = Date.now();
      while (this.stamps.length && now - this.stamps[0]! >= 60_000) this.stamps.shift();
      if (now >= this.pausedUntil && this.stamps.length < cap && !(priority === 'background' && this.bulkWaiting > 0)) {
        this.stamps.push(now);
        return;
      }
      await sleep(priority === 'live' ? 50 : 200);
    }
  }
}
