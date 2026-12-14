import type {
  DiagnosticStatus,
  PerformanceFilter,
  ProviderPerformanceTiming,
  RequestPerformanceSample,
  VerificationDiagnostics,
  VerificationDetails,
  VerificationRecord,
} from '@quorum-gate/shared-types';

import type { ProviderOutcome } from './diagnostics';
import { aggregatePerformance } from './performance';
import type {
  FailureDiagnostic,
  MonitoringEvent,
  MonitoringStoreApi,
  ProviderHealth,
} from './monitoring-store-types';

export type {
  FailureDiagnostic,
  MonitoringEvent,
  MonitoringSink,
  MonitoringStoreApi,
  ProviderHealth,
} from './monitoring-store-types';

export const MONITORING_LIMITS = {
  perListener: 1000,
  records: 10000,
  providersPerRecord: 32,
  providerHealth: 2048,
  failures: 200,
  textLength: 128,
} as const;

interface StoredEvent {
  record: VerificationRecord;
  sample: RequestPerformanceSample;
  diagnostics?: VerificationDiagnostics;
  diagnosticsEnabled: boolean;
}

function boundedIdentity(value: string): string {
  if (value.length > MONITORING_LIMITS.textLength) {
    throw new Error('Monitoring identifier exceeds the length limit');
  }

  return boundedText(value);
}

function boundedText(value: string): string {
  return Buffer.from(
    value.slice(0, MONITORING_LIMITS.textLength),
    'utf16le',
  ).toString('utf16le');
}

function providerTiming(provider: ProviderOutcome): ProviderPerformanceTiming {
  let outcome: ProviderPerformanceTiming['outcome'] = 'failure';
  if (provider.status === 'valid') {
    outcome = 'success';
  } else if (provider.status === 'timed-out') {
    outcome = 'timeout';
  } else if (provider.status === 'cancelled') {
    outcome = 'cancellation';
  }

  return {
    endpointId: boundedIdentity(provider.endpoint.id),
    endpointName: boundedText(provider.endpoint.name),
    startedAtMs: provider.startedAtMs ?? 0,
    queueDurationMs: provider.queueDurationMs ?? null,
    httpDurationMs: provider.httpDurationMs ?? provider.latencyMs ?? null,
    bodyDurationMs: provider.bodyDurationMs ?? null,
    validationDurationMs: provider.validationDurationMs ?? null,
    normalizationDurationMs: provider.normalizationDurationMs ?? null,
    totalDurationMs: provider.totalDurationMs ?? provider.latencyMs ?? 0,
    outcome,
    completed:
      Boolean(provider.contacted) &&
      provider.status !== 'cancelled' &&
      provider.status !== 'timed-out' &&
      (provider.status !== 'unavailable' || provider.httpStatus !== undefined),
  };
}

function boundedDetails(
  details: VerificationDetails | undefined,
): VerificationDetails | null {
  if (!details) {
    return null;
  }

  return {
    groups: details.groups.slice(0, MONITORING_LIMITS.providersPerRecord).map(
      (group) => ({
        endpointIds: group.endpointIds
          .slice(0, MONITORING_LIMITS.providersPerRecord)
          .map(boundedIdentity),
        count: group.count,
      }),
    ),
    ...(details.consensus
      ? {
          consensus: {
            strategy: boundedText(details.consensus.strategy),
            agreement: details.consensus.agreement,
            requiredQuorum: details.consensus.requiredQuorum,
            validResponses: details.consensus.validResponses,
            decision: details.consensus.decision,
            ...(details.consensus.selectedEndpoint
              ? {
                  selectedEndpoint: boundedIdentity(
                    details.consensus.selectedEndpoint,
                  ),
                }
              : {}),
            ...(details.consensus.rejectionReason
              ? {
                  rejectionReason: boundedText(
                    details.consensus.rejectionReason,
                  ),
                }
              : {}),
          },
        }
      : {}),
    outcomes: details.outcomes
      .slice(0, MONITORING_LIMITS.providersPerRecord)
      .map((outcome) => ({
        endpointId: boundedIdentity(outcome.endpointId),
        ...(outcome.endpointName
          ? { endpointName: boundedText(outcome.endpointName) }
          : {}),
        status: outcome.status,
      })),
  };
}

export class InMemoryMonitoringStore implements MonitoringStoreApi {
  private nextId = 1;
  private readonly events = new Map<number, StoredEvent>();
  private readonly listeners = new Map<string, Map<number, StoredEvent>>();
  private readonly health = new Map<string, ProviderHealth>();
  private readonly healthByListener = new Map<
    string,
    Map<string, ProviderHealth>
  >();
  private readonly failures = new Map<number, FailureDiagnostic>();
  private readonly counts = new Map<
    string,
    { successfulVerifications: number; failedVerifications: number }
  >();
  private droppedEvents = 0;

  record(event: MonitoringEvent): void {
    const listenerId = boundedIdentity(event.listenerId);
    const providers = event.providers.slice(
      0,
      MONITORING_LIMITS.providersPerRecord,
    );
    const providerTimings = providers.map(providerTiming);
    const timestamp = new Date().toISOString();
    const id = this.nextId++;
    const method = event.method === null ? null : boundedText(event.method);
    const record: VerificationRecord = {
      id,
      listenerId,
      timestamp,
      method,
      success: event.outcome === 'success',
      outcome: event.outcome,
      errorCode: event.errorCode,
      agreeingProviders: event.agreeingProviders,
      totalProviders: event.totalProviders,
      durationMs: event.durationMs,
      timedOutProviders: event.providers.reduce(
        (count, provider) => count + Number(provider.status === 'timed-out'),
        0,
      ),
      disagreements: event.disagreements,
      details: boundedDetails(event.details),
    };
    const sample: RequestPerformanceSample = {
      id,
      timestamp,
      listenerId,
      blockchain: boundedText(event.blockchain),
      method,
      consensusStrategy: boundedText(event.consensusStrategy),
      quorum: event.quorum,
      enabledProviders: event.totalProviders,
      configurationRevision: '',
      outcome: event.outcome,
      requestDurationMs: event.durationMs,
      validationDurationMs: null,
      timeToQuorumMs: null,
      timeToFinalDecisionMs: null,
      waitingAfterQuorumMs: null,
      responseSelectionWaitingMs: null,
      consensusEvaluationMs: null,
      responsePreparationMs: null,
      finalDecisionToResponseMs: null,
      providerTimings,
    };
    for (const timing of sample.providerTimings) {
      Object.freeze(timing);
    }
    Object.freeze(sample.providerTimings);
    Object.freeze(sample);
    const stored: StoredEvent = {
      record,
      sample,
      ...(event.outcome !== 'success' && event.diagnostics
        ? { diagnostics: event.diagnostics }
        : {}),
      diagnosticsEnabled: event.diagnosticsEnabled ?? true,
    };
    const history =
      this.listeners.get(listenerId) ?? new Map<number, StoredEvent>();
    this.listeners.set(listenerId, history);
    history.set(id, stored);
    this.events.set(id, stored);
    const counts = this.counts.get(listenerId) ?? {
      successfulVerifications: 0,
      failedVerifications: 0,
    };
    if (event.outcome === 'success') {
      counts.successfulVerifications++;
    } else if (event.outcome !== 'rejected') {
      counts.failedVerifications++;
    }
    this.counts.set(listenerId, counts);
    if (history.size > MONITORING_LIMITS.perListener) {
      this.removeOldest(history);
    }
    if (this.events.size > MONITORING_LIMITS.records) {
      this.removeOldest(this.events);
    }

    for (const [index, provider] of event.providers.entries()) {
      if (!provider.contacted || provider.status === 'cancelled') {
        continue;
      }
      const endpointId =
        providerTimings[index]?.endpointId ??
        boundedIdentity(provider.endpoint.id);
      const key = `${listenerId.length}:${listenerId}${endpointId}`;
      const previous = this.health.get(key);
      this.health.delete(key);
      const health: ProviderHealth = {
        listenerId,
        endpointId,
        timestamp,
        status: provider.status,
        latencyMs: provider.latencyMs ?? null,
        httpStatus: provider.httpStatus ?? null,
        lastSuccessAt:
          provider.status === 'valid'
            ? timestamp
            : (previous?.lastSuccessAt ?? null),
        lastError: provider.status === 'valid' ? null : provider.status,
      };
      this.health.set(key, health);
      const listenerHealth =
        this.healthByListener.get(listenerId) ??
        new Map<string, ProviderHealth>();
      this.healthByListener.set(listenerId, listenerHealth);
      listenerHealth.set(endpointId, health);
      if (this.health.size > MONITORING_LIMITS.providerHealth) {
        const oldest = this.health.keys().next().value;
        if (oldest !== undefined) {
          const evicted = this.health.get(oldest);
          this.health.delete(oldest);
          if (evicted) {
            const healthForListener = this.healthByListener.get(
              evicted.listenerId,
            );
            healthForListener?.delete(evicted.endpointId);
            if (healthForListener?.size === 0) {
              this.healthByListener.delete(evicted.listenerId);
            }
          }
        }
      }
    }
    if (event.outcome !== 'success') {
      this.failures.set(id, {
        recordId: id,
        listenerId,
        timestamp,
        outcome: event.outcome,
        errorCode: event.errorCode,
        providers: providers.map((provider, index) => ({
          endpointId: providerTimings[index].endpointId,
          status: provider.status,
          contacted: Boolean(provider.contacted),
          httpStatus: provider.httpStatus ?? null,
          disagreed: event.disagreeingEndpointIds.includes(
            provider.endpoint.id,
          ),
        })),
        omittedProviders: event.providers.length - providers.length,
      });
      if (this.failures.size > MONITORING_LIMITS.failures) {
        const oldest = this.failures.keys().next().value;
        if (oldest !== undefined) {
          this.failures.delete(oldest);
          const expired = this.events.get(oldest);
          if (expired) {
            expired.diagnostics = undefined;
          }
        }
      }
    }
  }

  private removeOldest(source: Map<number, StoredEvent>): void {
    const oldest = source.values().next().value;
    if (!oldest) {
      return;
    }
    const { id, listenerId } = oldest.record;
    this.events.delete(id);
    this.failures.delete(id);
    const history = this.listeners.get(listenerId);
    if (history?.delete(id)) {
      const counts = this.counts.get(listenerId);
      if (counts) {
        if (oldest.record.outcome === 'success') {
          counts.successfulVerifications--;
        } else if (oldest.record.outcome !== 'rejected') {
          counts.failedVerifications--;
        }
        if (
          counts.successfulVerifications === 0 &&
          counts.failedVerifications === 0
        ) {
          this.counts.delete(listenerId);
        }
      }
    }
    if (history?.size === 0) {
      this.listeners.delete(listenerId);
    }
    this.droppedEvents++;
  }

  history(
    listenerId: string,
    limit = MONITORING_LIMITS.perListener,
  ): VerificationRecord[] {
    const history = this.listeners.get(listenerId);
    if (!history || limit <= 0) {
      return [];
    }

    return [...history.values()]
      .slice(-Math.max(0, limit))
      .reverse()
      .map(({ record }) => ({ ...record }));
  }

  historyCounts(listenerId: string): {
    successfulVerifications: number;
    failedVerifications: number;
  } {
    const counts = this.counts.get(listenerId);
    return {
      successfulVerifications: counts?.successfulVerifications ?? 0,
      failedVerifications: counts?.failedVerifications ?? 0,
    };
  }

  providerHealth(listenerId: string): ProviderHealth[] {
    return [...(this.healthByListener.get(listenerId)?.values() ?? [])]
      .map((item) => ({ ...item }));
  }

  failureDiagnostics(listenerId: string): FailureDiagnostic[] {
    return [...this.failures.values()]
      .filter((item) => item.listenerId === listenerId)
      .sort((left, right) => right.recordId - left.recordId)
      .map((item) => ({
        ...item,
        providers: item.providers.map((provider) => ({ ...provider })),
      }));
  }

  listFailureDiagnostics(
    listenerId: string,
    before = Number.MAX_SAFE_INTEGER,
  ): FailureDiagnostic[] {
    return this.failureDiagnostics(listenerId).filter(
      (item) =>
        item.recordId < before &&
        this.events.get(item.recordId)?.diagnostics !== undefined,
    );
  }

  diagnostics(
    listenerId: string,
    recordId: number,
  ): { diagnostics: VerificationDiagnostics | null; status: DiagnosticStatus } {
    const event = this.events.get(recordId);
    if (!event || event.record.listenerId !== listenerId) {
      return { diagnostics: null, status: 'missing' };
    }
    if (!event.diagnosticsEnabled) {
      return { diagnostics: null, status: 'disabled' };
    }

    return {
      diagnostics: event.diagnostics ?? null,
      status: event.diagnostics ? 'available' : 'missing',
    };
  }

  hasRecord(listenerId: string, recordId: number): boolean {
    return this.events.get(recordId)?.record.listenerId === listenerId;
  }

  performance(
    listenerId: string,
    filter: Omit<PerformanceFilter, 'listenerId'> = {},
    granularity: 'recent' | 'hourly' | 'daily' = 'recent',
    runtime: Record<string, unknown> = {},
  ) {
    const samples = Array.from(
      this.listeners.get(listenerId)?.values() ?? [],
      ({ sample }) => sample,
    );
    return aggregatePerformance(
      samples,
      { ...filter, listenerId },
      runtime,
      this.droppedEvents,
      granularity,
    );
  }

  clear(): number {
    const deleted = this.events.size + this.health.size + this.failures.size;
    this.events.clear();
    this.listeners.clear();
    this.health.clear();
    this.healthByListener.clear();
    this.failures.clear();
    this.counts.clear();
    this.droppedEvents = 0;

    return deleted;
  }

  metrics(): { records: number; dropped: number } {
    return { records: this.events.size, dropped: this.droppedEvents };
  }
}
