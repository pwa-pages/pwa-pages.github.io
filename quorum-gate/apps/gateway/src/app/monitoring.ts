import { performance } from 'node:perf_hooks';
import type { FastifyBaseLogger } from 'fastify';

export class MonitoringQueue {
  private readonly queue: Array<() => void> = [];
  private dropped = 0;
  private scheduled = false;

  constructor(
    private readonly size: number,
    private readonly log: FastifyBaseLogger,
  ) {}

  enqueue(persist: () => void): boolean {
    if (this.queue.length >= this.size) {
      this.dropped++;
      return false;
    }
    this.queue.push(persist);
    this.schedule();
    return true;
  }

  get length(): number {
    return this.queue.length;
  }

  get droppedCount(): number {
    return this.dropped;
  }

  flushRemaining(): void {
    while (this.queue.length) {
      const persist = this.queue.shift();
      if (!persist) {
        continue;
      }
      try {
        persist();
      } catch (error) {
        this.log.error({ err: error }, 'Unable to persist monitoring record');
      }
    }
  }

  flush(): void {
    this.scheduled = false;
    const deadline = performance.now() + 4;
    let processed = 0;
    while (
      this.queue.length &&
      processed < 50 &&
      performance.now() < deadline
    ) {
      const persist = this.queue.shift();
      if (!persist) {
        break;
      }
      try {
        persist();
      } catch (error) {
        this.log.error({ err: error }, 'Unable to persist monitoring record');
      }
      processed++;
    }
    if (this.queue.length) {
      this.schedule();
    }
  }

  private schedule(): void {
    if (!this.scheduled) {
      this.scheduled = true;
      setImmediate(() => this.flush());
    }
  }
}
