import { createHash } from 'node:crypto';
import type {
  NumericStatistics,
  PerformanceAggregate,
  PerformanceFilter,
  RequestPerformanceSample,
  RpcListener,
} from '@quorum-gate/shared-types';

export function configurationRevision(listener: RpcListener): string {
  const enabledEndpoints = listener.endpoints
    .filter((endpoint) => endpoint.enabled)
    .map((endpoint) => endpoint.id)
    .sort();
  return createHash('sha256')
    .update(JSON.stringify({ quorum: listener.quorum, endpoints: enabledEndpoints, timeoutMs: listener.timeoutMs }))
    .digest('hex')
    .slice(0, 12);
}

export function percentile(values: number[], percentileValue: number): number | null {
  if (!values.length) {
    return null;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.max(0, Math.ceil((percentileValue / 100) * sorted.length) - 1);
  return sorted[index] ?? null;
}

export function numericStatistics(values: number[]): NumericStatistics {
  if (!values.length) {
    return { count: 0, average: null, min: null, max: null, p50: null, p95: null, p99: null };
  }
  return {
    count: values.length,
    average: values.reduce((sum, value) => sum + value, 0) / values.length,
    min: Math.min(...values),
    max: Math.max(...values),
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
  };
}

export class PerformanceMonitor {
  private readonly buffer: Array<RequestPerformanceSample | undefined>;
  private next = 0;
  private count = 0;
  private id = 0;
  private cache = new Map<string, { expiresAt: number; value: PerformanceAggregate }>();

  constructor(
    private readonly capacity: number,
    private readonly enabled: boolean,
  ) {
    this.buffer = new Array(Math.max(1, capacity));
  }

  get length(): number {
    return this.count;
  }

  clear(): void {
    this.buffer.fill(undefined);
    this.next = 0;
    this.count = 0;
    this.cache.clear();
  }

  record(sample: Omit<RequestPerformanceSample, 'id' | 'timestamp'>): void {
    if (!this.enabled) {
      return;
    }
    const stored: RequestPerformanceSample = {
      ...sample,
      id: ++this.id,
      timestamp: new Date().toISOString(),
    };
    this.buffer[this.next] = stored;
    this.next = (this.next + 1) % this.buffer.length;
    this.count = Math.min(this.count + 1, this.buffer.length);
    this.cache.clear();
  }

  samples(filter: PerformanceFilter = {}): RequestPerformanceSample[] {
    const ordered: RequestPerformanceSample[] = [];
    for (let offset = 0; offset < this.count; offset++) {
      const index = (this.next - this.count + offset + this.buffer.length) % this.buffer.length;
      const sample = this.buffer[index];
      if (sample) {
        ordered.push(sample);
      }
    }
    return ordered.filter((sample) => {
      if (filter.listenerId && sample.listenerId !== filter.listenerId) {return false;}
      if (filter.method && sample.method !== filter.method) {return false;}
      if (filter.consensusStrategy && sample.consensusStrategy !== filter.consensusStrategy) {return false;}
      if (filter.quorum !== undefined && sample.quorum !== filter.quorum) {return false;}
      if (filter.configurationRevision && sample.configurationRevision !== filter.configurationRevision) {return false;}
      if (filter.outcome && sample.outcome !== filter.outcome) {return false;}
      if (filter.since !== undefined && Date.parse(sample.timestamp) < filter.since) {return false;}
      if (filter.providerId && !sample.providerTimings.some((provider) => provider.endpointId === filter.providerId)) {return false;}
      return true;
    });
  }

  aggregate(filter: PerformanceFilter, runtime: Record<string, unknown>, dropped: number): PerformanceAggregate {
    const key = JSON.stringify(filter);
    const cached = this.cache.get(key);
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }
    const recent = this.samples(filter);
    const duration = numericStatistics(recent.map((sample) => sample.requestDurationMs));
    const timeToQuorum = numericStatistics(recent.flatMap((sample) => sample.timeToQuorumMs === null ? [] : [sample.timeToQuorumMs]));
    const timeToFinal = numericStatistics(recent.flatMap((sample) => sample.timeToFinalDecisionMs === null ? [] : [sample.timeToFinalDecisionMs]));
    const waiting = numericStatistics(recent.flatMap((sample) => sample.waitingAfterQuorumMs === null ? [] : [sample.waitingAfterQuorumMs]));
    const successful = recent.filter((sample) => sample.outcome === 'success').length;
    const rejected = recent.filter((sample) => sample.outcome === 'rejected').length;
    const failed = recent.filter((sample) => sample.outcome === 'failed').length;
    const elapsedSeconds = recent.length > 1
      ? Math.max(1, (Date.parse(recent[recent.length - 1].timestamp) - Date.parse(recent[0].timestamp)) / 1000)
      : 0;

    const byMethod = this.group(recent, (sample) => sample.method ?? 'unknown').map(([method, methodSamples]) => ({
      method,
      requestDuration: numericStatistics(methodSamples.map((sample) => sample.requestDurationMs)),
      timeToQuorum: numericStatistics(methodSamples.flatMap((sample) => sample.timeToQuorumMs === null ? [] : [sample.timeToQuorumMs])),
      timeToFinalDecision: numericStatistics(methodSamples.flatMap((sample) => sample.timeToFinalDecisionMs === null ? [] : [sample.timeToFinalDecisionMs])),
      waitingAfterQuorum: numericStatistics(methodSamples.flatMap((sample) => sample.waitingAfterQuorumMs === null ? [] : [sample.waitingAfterQuorumMs])),
      successRate: methodSamples.length ? methodSamples.filter((sample) => sample.outcome === 'success').length / methodSamples.length : null,
    }));

    const providers = new Map<string, RequestPerformanceSample['providerTimings'][number][] & { name?: string }>();
    for (const sample of recent) {
      for (const provider of sample.providerTimings) {
        const values = providers.get(provider.endpointId) ?? Object.assign([], { name: provider.endpointName });
        values.push(provider);
        providers.set(provider.endpointId, values);
      }
    }
    const byProvider = [...providers.entries()].map(([providerId, timings]) => {
      const completed = timings.filter((timing) => timing.completed);
      const count = timings.length;
      return {
        providerId,
        providerName: timings.name,
        requestCount: count,
        completedCount: completed.length,
        responseDuration: numericStatistics(completed.flatMap((timing) => timing.httpDurationMs === null ? [] : [timing.httpDurationMs])),
        queueDuration: numericStatistics(timings.flatMap((timing) => timing.queueDurationMs === null ? [] : [timing.queueDurationMs])),
        validationDuration: numericStatistics(timings.flatMap((timing) => timing.validationDurationMs === null ? [] : [timing.validationDurationMs])),
        normalizationDuration: numericStatistics(timings.flatMap((timing) => timing.normalizationDurationMs === null ? [] : [timing.normalizationDurationMs])),
        successRate: count ? timings.filter((timing) => timing.outcome === 'success').length / count : null,
        timeoutRate: count ? timings.filter((timing) => timing.outcome === 'timeout').length / count : null,
        cancellationRate: count ? timings.filter((timing) => timing.outcome === 'cancellation').length / count : null,
      };
    });

    const buckets = new Map<string, RequestPerformanceSample[]>();
    for (const sample of recent) {
      const minute = sample.timestamp.slice(0, 16);
      const bucket = buckets.get(minute) ?? [];
      bucket.push(sample);
      buckets.set(minute, bucket);
    }
    const timeSeries = [...buckets.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([minute, bucket]) => {
      const successfulCount = bucket.filter((sample) => sample.outcome === 'success').length;
      const rejectedCount = bucket.filter((sample) => sample.outcome === 'rejected').length;
      const failedCount = bucket.filter((sample) => sample.outcome === 'failed').length;
      return {
        timestamp: `${minute}:00.000Z`,
        requestDurationAverage: numericStatistics(bucket.map((sample) => sample.requestDurationMs)).average,
        requestDurationP95: numericStatistics(bucket.map((sample) => sample.requestDurationMs)).p95,
        timeToQuorumAverage: numericStatistics(bucket.flatMap((sample) => sample.timeToQuorumMs === null ? [] : [sample.timeToQuorumMs])).average,
        timeToFinalDecisionAverage: numericStatistics(bucket.flatMap((sample) => sample.timeToFinalDecisionMs === null ? [] : [sample.timeToFinalDecisionMs])).average,
        successful: successfulCount,
        rejected: rejectedCount,
        failed: failedCount,
      };
    });

    const aggregate: PerformanceAggregate = {
      overview: {
        requestsPerSecond: elapsedSeconds
          ? recent.length / elapsedSeconds
          : recent.length,
        requestDuration: duration,
        timeToQuorum,
        timeToFinalDecision: timeToFinal,
        waitingAfterQuorum: waiting,
        successRate: recent.length ? successful / recent.length : null,
        failureRate: recent.length ? (failed + rejected) / recent.length : null,
      },
      byMethod,
      byProvider,
      timeSeries,
      runtime,
      droppedMonitoringEvents: dropped,
      samples: recent,
    };
    if (this.cache.size >= 32) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (oldest) {this.cache.delete(oldest);}
    }
    this.cache.set(key, { expiresAt: now + 10_000, value: aggregate });
    return aggregate;
  }

  private group<T>(values: T[], keyFor: (value: T) => string): Array<[string, T[]]> {
    const groups = new Map<string, T[]>();
    for (const value of values) {
      const key = keyFor(value);
      const group = groups.get(key) ?? [];
      group.push(value);
      groups.set(key, group);
    }
    return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right));
  }
}
