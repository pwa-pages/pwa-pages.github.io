import type { FastifyBaseLogger } from 'fastify';

export class MonitoringMaintenance {
  private timer: NodeJS.Timeout | undefined;
  private stopped = true;

  constructor(
    private readonly step: () => boolean,
    private readonly log: Pick<FastifyBaseLogger, 'error'>,
  ) {}

  start(): void {
    if (!this.stopped) {
      return;
    }
    this.stopped = false;
    this.schedule(1000);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private schedule(delay: number): void {
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.stopped) {
        return;
      }

      let more = false;
      try {
        more = this.step();
      } catch (error) {
        this.log.error({ err: error }, 'Unable to maintain monitoring retention');
      }
      if (!this.stopped) {
        this.schedule(more ? 1 : 1000);
      }
    }, delay);
    this.timer.unref();
  }
}
