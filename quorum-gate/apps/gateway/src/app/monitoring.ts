import { performance } from 'node:perf_hooks';

import type { FastifyBaseLogger } from 'fastify';

type MonitoringEvent = {
  persist: () => void;
  coalesceKey?: string;
  barrier?: boolean;
};

export class MonitoringQueue {
  private readonly queue: MonitoringEvent[] = [];
  private dropped = 0;
  private scheduled = false;

  constructor(
    private readonly size: number,
    private readonly log: Pick<FastifyBaseLogger, 'error'>,
    private readonly transaction: (persist: () => void) => void,
  ) {}

  enqueue(persist: () => void, coalesceKey?: string): boolean {
    return this.add({ persist, coalesceKey });
  }

  enqueueBarrier(release: () => void): boolean {
    return this.add({ persist: release, barrier: true });
  }

  private add(event: MonitoringEvent): boolean {
    if (this.queue.length >= this.size) {
      this.dropped++;
      return false;
    }
    if (event.coalesceKey !== undefined) {
      for (let index = this.queue.length - 1; index >= 0; index--) {
        const previous = this.queue[index];
        if (previous.barrier) {
          break;
        }
        if (previous.coalesceKey === event.coalesceKey) {
          this.queue.splice(index, 1);
          break;
        }
      }
    }
    this.queue.push(event);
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
      this.flushBatch();
    }
  }

  flush(): void {
    this.scheduled = false;
    this.flushBatch();
    if (this.queue.length) {
      this.schedule();
    }
  }

  private flushBatch(): void {
    if (this.queue.length === 0) {
      return;
    }
    if (this.queue[0]?.barrier) {
      this.queue.shift()?.persist();
      return;
    }

    const deadline = performance.now() + 4;
    let processed = 0;
    try {
      this.transaction(() => {
        while (
          this.queue.length &&
          !this.queue[0].barrier &&
          processed < 50 &&
          (processed === 0 || performance.now() < deadline)
        ) {
          const event = this.queue.shift();
          if (!event) {
            break;
          }
          try {
            event.persist();
          } catch (error) {
            this.log.error(
              { err: error },
              'Unable to persist monitoring record',
            );
          }
          processed++;
        }
      });
    } catch (error) {
      if (processed === 0 && this.queue.length) {
        this.queue.shift();
        processed++;
      }
      this.dropped += processed;
      this.log.error({ err: error }, 'Unable to commit monitoring batch');
    }
  }

  private schedule(): void {
    if (!this.scheduled) {
      this.scheduled = true;
      setImmediate(() => this.flush());
    }
  }
}
