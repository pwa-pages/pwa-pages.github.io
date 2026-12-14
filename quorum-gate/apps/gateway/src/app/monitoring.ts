import { performance } from 'node:perf_hooks';

import type { FastifyBaseLogger } from 'fastify';

type MonitoringEvent = {
  persist: () => void;
  coalesceKey?: string;
  barrier?: boolean;
  workUnits: number;
};

const MAX_BATCH_EVENTS = 16;
const MAX_BATCH_WORK_UNITS = 64;
const FLUSH_WINDOW_MS = 25;

export class MonitoringQueue {
  private readonly queue: MonitoringEvent[] = [];
  private dropped = 0;
  private scheduled: NodeJS.Timeout | undefined;
  private scheduledImmediately = false;

  constructor(
    private readonly size: number,
    private readonly log: Pick<FastifyBaseLogger, 'error'>,
    private readonly transaction: (persist: () => void) => void,
  ) {}

  enqueue(persist: () => void, coalesceKey?: string, workUnits = 1): boolean {
    return this.add({ persist, coalesceKey, workUnits });
  }

  enqueueBarrier(release: () => void): boolean {
    return this.add({ persist: release, barrier: true, workUnits: 0 });
  }

  private add(event: MonitoringEvent): boolean {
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
    if (this.queue.length >= this.size) {
      this.dropped++;
      return false;
    }
    this.queue.push(event);
    this.schedule(
      event.barrier === true || this.queue.length >= MAX_BATCH_EVENTS,
    );
    return true;
  }

  get length(): number {
    return this.queue.length;
  }

  get droppedCount(): number {
    return this.dropped;
  }

  flushRemaining(): void {
    this.cancelScheduled();
    while (this.queue.length) {
      this.flushBatch();
    }
  }

  flush(): void {
    this.cancelScheduled();
    this.flushBatch();
    if (this.queue.length) {
      this.schedule(true);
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
    let failed = 0;
    let workUnits = 0;
    try {
      this.transaction(() => {
        while (
          this.queue.length &&
          !this.queue[0].barrier &&
          processed < MAX_BATCH_EVENTS &&
          (processed === 0 ||
            workUnits + this.queue[0].workUnits <= MAX_BATCH_WORK_UNITS) &&
          (processed === 0 || performance.now() < deadline)
        ) {
          const event = this.queue.shift();
          if (!event) {
            break;
          }
          workUnits += event.workUnits;
          try {
            event.persist();
          } catch (error) {
            this.dropped++;
            failed++;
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
      this.dropped += processed - failed;
      this.log.error({ err: error }, 'Unable to commit monitoring batch');
    }
  }

  private cancelScheduled(): void {
    if (this.scheduled) {
      clearTimeout(this.scheduled);
      this.scheduled = undefined;
    }
    this.scheduledImmediately = false;
  }

  private schedule(immediate = false): void {
    if (immediate && !this.scheduledImmediately) {
      this.cancelScheduled();
      this.scheduledImmediately = true;
      this.scheduled = setTimeout(() => this.flush(), 0);
      return;
    }
    if (!this.scheduled) {
      this.scheduled = setTimeout(() => this.flush(), FLUSH_WINDOW_MS);
    }
  }
}
