import type { DatabaseSync } from 'node:sqlite';
import type { RequestPerformanceSample } from '@quorum-gate/shared-types';
import type { Granularity, MetricMap, RollupSampleInput } from './persistent-performance-types';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const CLEANUP_BATCH_SIZE = 1000;

export interface PerformanceRetentionDays {
  hourlyDays?: number;
  dailyDays?: number;
}

export function ensurePerformanceSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS performance_eviction_watermark (
      granularity TEXT PRIMARY KEY,
      bucket_start TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS performance_hourly (
      id INTEGER PRIMARY KEY,
      bucket_start TEXT NOT NULL,
      listener_id TEXT NOT NULL,
      blockchain TEXT NOT NULL,
      method TEXT NOT NULL,
      consensus_strategy TEXT NOT NULL,
      quorum INTEGER NOT NULL,
      configuration_revision TEXT NOT NULL,
      outcome TEXT NOT NULL,
      requests INTEGER NOT NULL,
      metrics_json TEXT NOT NULL,
      UNIQUE(bucket_start, listener_id, blockchain, method, consensus_strategy, quorum,
        configuration_revision, outcome)
    );
    CREATE INDEX IF NOT EXISTS performance_hourly_bucket
      ON performance_hourly(bucket_start);
    CREATE INDEX IF NOT EXISTS performance_hourly_filter
      ON performance_hourly(listener_id, method, consensus_strategy, quorum,
        configuration_revision, outcome, bucket_start);
    CREATE TABLE IF NOT EXISTS performance_daily (
      id INTEGER PRIMARY KEY,
      bucket_start TEXT NOT NULL,
      listener_id TEXT NOT NULL,
      blockchain TEXT NOT NULL,
      method TEXT NOT NULL,
      consensus_strategy TEXT NOT NULL,
      quorum INTEGER NOT NULL,
      configuration_revision TEXT NOT NULL,
      outcome TEXT NOT NULL,
      requests INTEGER NOT NULL,
      metrics_json TEXT NOT NULL,
      UNIQUE(bucket_start, listener_id, blockchain, method, consensus_strategy, quorum,
        configuration_revision, outcome)
    );
    CREATE INDEX IF NOT EXISTS performance_daily_bucket
      ON performance_daily(bucket_start);
    CREATE INDEX IF NOT EXISTS performance_daily_filter
      ON performance_daily(listener_id, method, consensus_strategy, quorum,
        configuration_revision, outcome, bucket_start);
    CREATE TABLE IF NOT EXISTS performance_provider_hourly (
      id INTEGER PRIMARY KEY,
      bucket_start TEXT NOT NULL,
      listener_id TEXT NOT NULL,
      blockchain TEXT NOT NULL,
      method TEXT NOT NULL,
      consensus_strategy TEXT NOT NULL,
      quorum INTEGER NOT NULL,
      configuration_revision TEXT NOT NULL,
      outcome TEXT NOT NULL,
      endpoint_id TEXT NOT NULL,
      endpoint_name TEXT,
      requests INTEGER NOT NULL,
      completed INTEGER NOT NULL,
      successes INTEGER NOT NULL,
      timeouts INTEGER NOT NULL,
      cancellations INTEGER NOT NULL,
      metrics_json TEXT NOT NULL,
      UNIQUE(bucket_start, listener_id, blockchain, method, consensus_strategy, quorum,
        configuration_revision, outcome, endpoint_id)
    );
    CREATE INDEX IF NOT EXISTS performance_provider_hourly_bucket
      ON performance_provider_hourly(bucket_start);
    CREATE INDEX IF NOT EXISTS performance_provider_hourly_filter
      ON performance_provider_hourly(listener_id, endpoint_id, bucket_start);
    CREATE TABLE IF NOT EXISTS performance_provider_daily (
      id INTEGER PRIMARY KEY,
      bucket_start TEXT NOT NULL,
      listener_id TEXT NOT NULL,
      blockchain TEXT NOT NULL,
      method TEXT NOT NULL,
      consensus_strategy TEXT NOT NULL,
      quorum INTEGER NOT NULL,
      configuration_revision TEXT NOT NULL,
      outcome TEXT NOT NULL,
      endpoint_id TEXT NOT NULL,
      endpoint_name TEXT,
      requests INTEGER NOT NULL,
      completed INTEGER NOT NULL,
      successes INTEGER NOT NULL,
      timeouts INTEGER NOT NULL,
      cancellations INTEGER NOT NULL,
      metrics_json TEXT NOT NULL,
      UNIQUE(bucket_start, listener_id, blockchain, method, consensus_strategy, quorum,
        configuration_revision, outcome, endpoint_id)
    );
    CREATE INDEX IF NOT EXISTS performance_provider_daily_bucket
      ON performance_provider_daily(bucket_start);
    CREATE INDEX IF NOT EXISTS performance_provider_daily_filter
      ON performance_provider_daily(listener_id, endpoint_id, bucket_start);
  `);
}

export function recordPerformanceSample(db: DatabaseSync, input: RollupSampleInput): void {
  const timestamp = input.timestamp ?? new Date().toISOString();
  const timestampMs = Date.parse(timestamp);
  if (!Number.isFinite(timestampMs)) {
    throw new TypeError('Performance sample timestamp must be a valid ISO date');
  }

  db.exec('SAVEPOINT record_performance_sample');
  try {
    for (const granularity of ['hourly', 'daily'] as const) {
      const bucketMs = granularity === 'hourly' ? HOUR_MS : DAY_MS;
      const bucketStart = new Date(Math.floor(timestampMs / bucketMs) * bucketMs).toISOString();
      upsertRequest(db, granularity, bucketStart, input);
      for (const provider of input.providerTimings) {
        upsertProvider(db, granularity, bucketStart, input, provider);
      }
    }
    db.exec('RELEASE record_performance_sample');
  } catch (error) {
    db.exec('ROLLBACK TO record_performance_sample; RELEASE record_performance_sample');
    throw error;
  }
}

export function cleanupPerformance(
  db: DatabaseSync,
  now = Date.now(),
  batchSize = CLEANUP_BATCH_SIZE,
  retention: PerformanceRetentionDays = {},
): { hourly: number; daily: number } {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > CLEANUP_BATCH_SIZE) {
    throw new RangeError(`Cleanup batch size must be between 1 and ${CLEANUP_BATCH_SIZE}`);
  }
  const hourlyDays = retention.hourlyDays ?? 30;
  const dailyDays = retention.dailyDays ?? 90;
  if (!Number.isSafeInteger(hourlyDays) || hourlyDays < 1
    || !Number.isSafeInteger(dailyDays) || dailyDays < 1) {
    throw new RangeError('Performance retention days must be positive safe integers');
  }
  const hourlyCutoff = new Date(now - hourlyDays * DAY_MS).toISOString();
  const dailyCutoff = new Date(now - dailyDays * DAY_MS).toISOString();
  const hourly = deleteBatch(db, 'performance_hourly', hourlyCutoff, batchSize)
    + deleteBatch(db, 'performance_provider_hourly', hourlyCutoff, batchSize);
  const daily = deleteBatch(db, 'performance_daily', dailyCutoff, batchSize)
    + deleteBatch(db, 'performance_provider_daily', dailyCutoff, batchSize);

  return { hourly, daily };
}

function upsertRequest(db: DatabaseSync, granularity: Granularity, bucketStart: string, sample: RollupSampleInput): void {
  const table = `performance_${granularity}`;
  const dimensions = getDimensions(bucketStart, sample);
  const existing = db.prepare(
    `SELECT id, requests, metrics_json FROM ${table}
     WHERE bucket_start = ? AND listener_id = ? AND blockchain = ? AND method = ?
       AND consensus_strategy = ? AND quorum = ? AND configuration_revision = ? AND outcome = ?`,
  ).get(...dimensions) as { id: number; requests: number; metrics_json: string } | undefined;
  const metrics = existing ? JSON.parse(existing.metrics_json) as MetricMap : {};
  addRequestMetrics(metrics, sample);
  if (existing) {
    db.prepare(`UPDATE ${table} SET requests = ?, metrics_json = ? WHERE id = ?`)
      .run(existing.requests + 1, JSON.stringify(metrics), existing.id);
  } else {
    db.prepare(
      `INSERT INTO ${table}(bucket_start, listener_id, blockchain, method, consensus_strategy,
        quorum, configuration_revision, outcome, requests, metrics_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(...dimensions, JSON.stringify(metrics));
  }
}

function upsertProvider(
  db: DatabaseSync,
  granularity: Granularity,
  bucketStart: string,
  sample: RollupSampleInput,
  provider: RequestPerformanceSample['providerTimings'][number],
): void {
  const table = `performance_provider_${granularity}`;
  const dimensions = [...getDimensions(bucketStart, sample), provider.endpointId];
  const existing = db.prepare(
    `SELECT id, requests, completed, successes, timeouts, cancellations, metrics_json
     FROM ${table} WHERE bucket_start = ? AND listener_id = ? AND blockchain = ? AND method = ?
       AND consensus_strategy = ? AND quorum = ? AND configuration_revision = ?
       AND outcome = ? AND endpoint_id = ?`,
  ).get(...dimensions) as {
    id: number; requests: number; completed: number; successes: number;
    timeouts: number; cancellations: number; metrics_json: string;
  } | undefined;
  const metrics = existing ? JSON.parse(existing.metrics_json) as MetricMap : {};
  addRequestMetrics(metrics, sample);
  addMetric(metrics, 'httpDurationMs', provider.completed ? provider.httpDurationMs : null);
  addMetric(metrics, 'queueDurationMs', provider.queueDurationMs);
  addMetric(metrics, 'providerValidationDurationMs', provider.validationDurationMs);
  addMetric(metrics, 'normalizationDurationMs', provider.normalizationDurationMs);
  const increments = {
    completed: Number(provider.completed),
    successes: Number(provider.outcome === 'success'),
    timeouts: Number(provider.outcome === 'timeout'),
    cancellations: Number(provider.outcome === 'cancellation'),
  };
  if (existing) {
    db.prepare(
      `UPDATE ${table} SET requests = ?, completed = ?, successes = ?, timeouts = ?,
        cancellations = ?, endpoint_name = ?, metrics_json = ? WHERE id = ?`,
    ).run(
      existing.requests + 1,
      existing.completed + increments.completed,
      existing.successes + increments.successes,
      existing.timeouts + increments.timeouts,
      existing.cancellations + increments.cancellations,
      provider.endpointName ?? null,
      JSON.stringify(metrics),
      existing.id,
    );
  } else {
    db.prepare(
      `INSERT INTO ${table}(bucket_start, listener_id, blockchain, method, consensus_strategy,
        quorum, configuration_revision, outcome, endpoint_id, endpoint_name, requests, completed,
        successes, timeouts, cancellations, metrics_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
    ).run(
      ...getDimensions(bucketStart, sample),
      provider.endpointId,
      provider.endpointName ?? null,
      increments.completed,
      increments.successes,
      increments.timeouts,
      increments.cancellations,
      JSON.stringify(metrics),
    );
  }
}

function getDimensions(bucketStart: string, sample: RollupSampleInput): (string | number)[] {
  return [
    bucketStart,
    sample.listenerId,
    sample.blockchain,
    sample.method ?? '',
    sample.consensusStrategy,
    sample.quorum,
    sample.configurationRevision,
    sample.outcome,
  ];
}

function addRequestMetrics(metrics: MetricMap, sample: RollupSampleInput): void {
  for (const key of ['requestDurationMs', 'validationDurationMs', 'timeToQuorumMs',
    'timeToFinalDecisionMs', 'waitingAfterQuorumMs'] as const) {
    addMetric(metrics, key, sample[key]);
  }
}

function addMetric(metrics: MetricMap, name: string, value: number | null): void {
  if (value === null || !Number.isFinite(value)) {
    return;
  }
  const current = metrics[name];
  if (current) {
    current.count++;
    current.sum += value;
    current.min = Math.min(current.min, value);
    current.max = Math.max(current.max, value);
  } else {
    metrics[name] = { count: 1, sum: value, min: value, max: value };
  }
}

function deleteBatch(db: DatabaseSync, table: string, cutoff: string, batchSize: number): number {
  const result = db.prepare(
    `DELETE FROM ${table} WHERE id IN (
      SELECT id FROM ${table} WHERE bucket_start < ? ORDER BY bucket_start LIMIT ?
    )`,
  ).run(cutoff, batchSize);
  return Number(result.changes);
}
