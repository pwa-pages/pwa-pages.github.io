import { numericStatistics, percentile, PerformanceMonitor } from './performance';
import type { RequestPerformanceSample } from '@quorum-gate/shared-types';

function sample(overrides: Partial<RequestPerformanceSample> = {}): Omit<RequestPerformanceSample, 'id' | 'timestamp'> {
  return {
    listenerId: 'listener-1',
    blockchain: 'bsc',
    method: 'eth_blockNumber',
    consensusStrategy: 'strict-equality',
    quorum: 2,
    enabledProviders: 3,
    configurationRevision: 'revision-a',
    outcome: 'success',
    requestDurationMs: 100,
    validationDurationMs: 10,
    timeToQuorumMs: 40,
    timeToFinalDecisionMs: 50,
    waitingAfterQuorumMs: 10,
    responseSelectionWaitingMs: null,
    consensusEvaluationMs: 5,
    responsePreparationMs: 2,
    finalDecisionToResponseMs: 48,
    providerTimings: [],
    ...overrides,
  };
}

describe('performance monitoring', () => {
  it('calculates percentiles from numeric measurements', () => {
    expect(percentile([1, 2, 3, 4], 95)).toBe(4);
    expect(numericStatistics([1, 2, 3, 4]).average).toBe(2.5);
  });

  it('keeps a bounded ring and separates configuration revisions', () => {
    const monitor = new PerformanceMonitor(3, true);
    monitor.record(sample({ configurationRevision: 'a', requestDurationMs: 10 }));
    monitor.record(sample({ configurationRevision: 'a', requestDurationMs: 20 }));
    monitor.record(sample({ configurationRevision: 'b', requestDurationMs: 30 }));
    monitor.record(sample({ configurationRevision: 'b', requestDurationMs: 40 }));

    expect(monitor.length).toBe(3);
    expect(monitor.samples({ configurationRevision: 'a' }).map((item) => item.requestDurationMs)).toEqual([20]);
  });

  it('caches aggregates and can disable monitoring', () => {
    const monitor = new PerformanceMonitor(10, false);
    monitor.record(sample());
    expect(monitor.length).toBe(0);

    const enabled = new PerformanceMonitor(10, true);
    enabled.record(sample());
    const first = enabled.aggregate({}, {}, 0);
    const second = enabled.aggregate({}, {}, 0);
    expect(first.overview.requestDuration.average).toBe(100);
    expect(second).toBe(first);
  });
});
