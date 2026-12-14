import { MonitoringQueue } from './monitoring';
import type { SampleInput } from './persistent-performance';
import { GatewayRepository } from './repository';

describe('monitoring batches', () => {
  const record = {
    listenerId: 'listener',
    timestamp: new Date().toISOString(),
    success: true,
    agreeingProviders: 1,
    totalProviders: 1,
    durationMs: 1,
    timedOutProviders: 0,
    disagreements: 0,
    details: null,
  };
  const sample: SampleInput = {
    timestamp: record.timestamp,
    listenerId: 'listener',
    blockchain: 'bsc',
    method: 'eth_chainId',
    consensusStrategy: 'strict-equality',
    quorum: 1,
    enabledProviders: 1,
    configurationRevision: 'revision',
    outcome: 'success',
    requestDurationMs: 10,
    validationDurationMs: 1,
    timeToQuorumMs: 5,
    timeToFinalDecisionMs: 5,
    waitingAfterQuorumMs: 0,
    responseSelectionWaitingMs: null,
    consensusEvaluationMs: 1,
    responsePreparationMs: 1,
    finalDecisionToResponseMs: 1,
    providerTimings: [
      {
        endpointId: 'provider',
        endpointName: 'Provider',
        startedAtMs: 0,
        queueDurationMs: 1,
        httpDurationMs: 2,
        bodyDurationMs: 1,
        validationDurationMs: 1,
        normalizationDurationMs: 1,
        totalDurationMs: 3,
        outcome: 'success',
        completed: true,
      },
    ],
  };

  it('coalesces health updates without crossing a barrier', () => {
    const calls: string[] = [];
    const transaction = jest.fn((persist: () => void) => {
      calls.push('begin');
      persist();
      calls.push('commit');
    });
    const log = { error: jest.fn() };
    const queue = new MonitoringQueue(20, log, transaction);
    queue.enqueue(() => calls.push('old'), 'provider');
    queue.enqueue(() => calls.push('history'));
    queue.enqueue(() => calls.push('latest'), 'provider');
    queue.enqueueBarrier(() => calls.push('barrier'));
    queue.enqueue(() => calls.push('after'), 'provider');

    queue.flushRemaining();

    expect(calls).toEqual([
      'begin',
      'history',
      'latest',
      'commit',
      'barrier',
      'begin',
      'after',
      'commit',
    ]);
    expect(queue.droppedCount).toBe(0);
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it('coalesces health during the bounded window and flushes at the deadline', () => {
    jest.useFakeTimers();
    try {
      const calls: string[] = [];
      const transaction = jest.fn((persist: () => void) => persist());
      const queue = new MonitoringQueue(2, { error: jest.fn() }, transaction);
      queue.enqueue(() => calls.push('old'), 'provider');
      jest.advanceTimersByTime(20);
      queue.enqueue(() => calls.push('new'), 'provider');
      expect(calls).toEqual([]);
      jest.advanceTimersByTime(5);
      expect(calls).toEqual(['new']);
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(queue.droppedCount).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('replaces a pending health update even when the queue is full', () => {
    const calls: string[] = [];
    const queue = new MonitoringQueue(2, { error: jest.fn() }, (persist) =>
      persist(),
    );
    queue.enqueue(() => calls.push('old'), 'provider');
    queue.enqueue(() => calls.push('history'));
    expect(queue.enqueue(() => calls.push('new'), 'provider')).toBe(true);
    expect(queue.enqueue(() => calls.push('dropped'))).toBe(false);
    queue.flushRemaining();
    expect(calls).toEqual(['history', 'new']);
    expect(queue.droppedCount).toBe(1);
  });

  it('bounds aggregate work per transaction while allowing a single large event', () => {
    const sizes: number[] = [];
    let size = 0;
    const queue = new MonitoringQueue(20, { error: jest.fn() }, (persist) => {
      size = 0;
      persist();
      sizes.push(size);
    });
    for (const units of [30, 30, 30, 100, 1]) {
      queue.enqueue(
        () => {
          size += units;
        },
        undefined,
        units,
      );
    }
    queue.flushRemaining();
    expect(sizes).toEqual([60, 30, 100, 1]);
  });

  it('limits each transaction and isolates failures between events', () => {
    const log = { error: jest.fn() };
    let current = 0;
    const sizes: number[] = [];
    const queue = new MonitoringQueue(200, log, (persist) => {
      current = 0;
      persist();
      sizes.push(current);
    });
    for (let index = 0; index < 120; index++) {
      queue.enqueue(() => {
        current++;
        if (index === 2) {
          throw new Error('test failure');
        }
      });
    }

    queue.flushRemaining();

    expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(120);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(50);
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(queue.droppedCount).toBe(1);
  });

  it('counts and reports events lost when a batch cannot commit', () => {
    const log = { error: jest.fn() };
    const queue = new MonitoringQueue(10, log, (persist) => {
      persist();
      throw new Error('commit failed');
    });
    queue.enqueue(() => undefined);
    queue.enqueue(() => undefined);

    queue.flushRemaining();

    expect(queue.droppedCount).toBe(2);
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      'Unable to commit monitoring batch',
    );
  });

  it('does not count the same failed event twice when the transaction fails', () => {
    const queue = new MonitoringQueue(10, { error: jest.fn() }, (persist) => {
      persist();
      throw new Error('commit failed');
    });
    queue.enqueue(() => {
      throw new Error('event failed');
    });
    queue.enqueue(() => undefined);
    queue.flushRemaining();
    expect(queue.droppedCount).toBe(2);
  });

  it('does not open a transaction when a scheduled flush finds an empty queue', () => {
    const transaction = jest.fn((persist: () => void) => persist());
    const queue = new MonitoringQueue(10, { error: jest.fn() }, transaction);
    queue.enqueue(() => undefined);
    queue.flushRemaining();

    queue.flush();

    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('rolls back the entire batch but keeps configuration and isolates a failed record', () => {
    const repository = new GatewayRepository(':memory:');
    const listener = {
      id: 'listener',
      slug: 'listener',
      name: 'Listener',
      blockchain: 'bsc' as const,
      enabled: false,
      quorum: 1,
      timeoutMs: 2000,
      endpoints: [],
    };
    try {
      repository.saveListeners([listener]);
      expect(() =>
        repository.runMonitoringBatch(() => {
          repository.recordProviderHealth('provider', 'listener', 2, null);
          repository.recordPerformanceSample(sample);
          repository.recordVerification(record);
          throw new Error('rollback');
        }),
      ).toThrow('rollback');
      expect(repository.getHistory('listener', 10)).toEqual([]);
      expect(repository.getProviderHealth('listener')).toEqual([]);
      expect(repository.listListeners()).toEqual([listener]);
      expect(
        repository.getPersistentPerformance('hourly', {}, {}, 0).overview
          .requestDuration.count,
      ).toBe(0);

      repository.runMonitoringBatch(() => {
        expect(() =>
          repository.recordVerification(
            { ...record, success: false, timestamp: 'invalid' },
            { incomingRequest: '', outgoingResponse: '', endpoints: [] },
          ),
        ).toThrow();
        repository.recordVerification(record);
        repository.recordProviderHealth('provider', 'listener', 3, null);
        repository.recordPerformanceSample(sample);
        repository.recordPerformanceSample({
          ...sample,
          requestDurationMs: 20,
        });
      });
      expect(repository.getHistory('listener', 10)).toHaveLength(1);
      expect(repository.getProviderHealth('listener')[0].lastLatencyMs).toBe(3);
      for (const granularity of ['hourly', 'daily'] as const) {
        const aggregate = repository.getPersistentPerformance(
          granularity,
          {},
          {},
          0,
        );
        expect(aggregate.overview.requestDuration).toMatchObject({
          count: 2,
          average: 15,
          min: 10,
          max: 20,
        });
        expect(aggregate.byProvider[0]).toMatchObject({
          providerId: 'provider',
          requestCount: 2,
          completedCount: 2,
        });
      }
    } finally {
      repository.close();
    }
  });
});
