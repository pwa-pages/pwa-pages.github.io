import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  RpcListener,
  VerificationRecord,
  VerificationDiagnostics,
  DiagnosticStatus,
} from '@quorum-gate/shared-types';

export class GatewayRepository {
  private readonly db: DatabaseSync;
  private readonly migrations = [
    `CREATE TABLE listeners (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      config_json TEXT NOT NULL
    );
    CREATE TABLE provider_health (
      endpoint_id TEXT PRIMARY KEY,
      listener_id TEXT NOT NULL,
      last_success_at TEXT,
      last_error TEXT,
      last_latency_ms REAL
    );
    CREATE TABLE verification_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      listener_id TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      success INTEGER NOT NULL,
      agreeing_providers INTEGER NOT NULL,
      total_providers INTEGER NOT NULL,
      duration_ms REAL NOT NULL,
      timed_out_providers INTEGER NOT NULL,
      disagreements INTEGER NOT NULL
    );
    CREATE INDEX verification_history_listener_time
      ON verification_history(listener_id, timestamp DESC);`,
    `UPDATE listeners SET config_json = json_set(
      config_json, '$.endpoints',
      json(COALESCE((SELECT json_group_array(json_remove(value, '$.role'))
        FROM json_each(listeners.config_json, '$.endpoints')), '[]'))
    );
    ALTER TABLE verification_history ADD COLUMN details_json TEXT;`,
    `ALTER TABLE verification_history ADD COLUMN diagnostics_json TEXT;`,
    `ALTER TABLE verification_history ADD COLUMN diagnostics_status TEXT NOT NULL DEFAULT 'missing';
     UPDATE verification_history SET diagnostics_status = 'available' WHERE diagnostics_json IS NOT NULL;`,
    `UPDATE verification_history SET disagreements = (
       SELECT COALESCE(SUM(json_extract(value, '$.count')), 0)
         - COALESCE(json_extract(verification_history.details_json, '$.groups[0].count'), 0)
       FROM json_each(verification_history.details_json, '$.groups')
     ) WHERE details_json IS NOT NULL AND json_type(details_json, '$.groups') = 'array';`,
    `ALTER TABLE verification_history ADD COLUMN outcome TEXT;
     ALTER TABLE verification_history ADD COLUMN batch_id TEXT;
     ALTER TABLE verification_history ADD COLUMN method TEXT;
     ALTER TABLE verification_history ADD COLUMN error_code INTEGER;
     UPDATE verification_history SET outcome = CASE WHEN success = 1 THEN 'success' ELSE 'failed' END;`,
    `CREATE INDEX verification_history_diagnostics_id
      ON verification_history(id DESC) WHERE diagnostics_json IS NOT NULL;
     CREATE INDEX verification_history_listener_id
      ON verification_history(listener_id, id DESC);`,
  ];

  constructor(databasePath: string) {
    if (databasePath !== ':memory:') {
      mkdirSync(dirname(databasePath), { recursive: true });
    }
    this.db = new DatabaseSync(databasePath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 1000;');
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)',
    );
    const current =
      (
        this.db
          .prepare('SELECT MAX(version) AS version FROM schema_migrations')
          .get() as { version: number | null } | undefined
      )?.version ?? 0;
    for (
      let version = current + 1;
      version <= this.migrations.length;
      version++
    ) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(this.migrations[version - 1]);
        this.db
          .prepare('INSERT INTO schema_migrations(version) VALUES (?)')
          .run(version);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  listListeners(): RpcListener[] {
    const rows = this.db
      .prepare('SELECT config_json FROM listeners ORDER BY rowid')
      .all() as { config_json: string }[];
    return rows.map((row) => JSON.parse(row.config_json) as RpcListener);
  }

  saveListeners(listeners: RpcListener[]): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM listeners').run();
      const insert = this.db.prepare(
        'INSERT INTO listeners(id, slug, config_json) VALUES (?, ?, ?)',
      );
      for (const listener of listeners) {
        insert.run(listener.id, listener.slug, JSON.stringify(listener));
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  recordVerification(
    record: Omit<VerificationRecord, 'id'>,
    diagnostics?: VerificationDiagnostics,
    maxDiagnostics = 100,
  ): void {
    this.db
      .prepare(
        `INSERT INTO verification_history(
          listener_id, timestamp, success, agreeing_providers, total_providers,
          duration_ms, timed_out_providers, disagreements, details_json, diagnostics_json, diagnostics_status,
          outcome, batch_id, method, error_code
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.listenerId,
        record.timestamp,
        Number(record.success),
        record.agreeingProviders,
        record.totalProviders,
        record.durationMs,
        record.timedOutProviders,
        record.disagreements,
        record.details === null ? null : JSON.stringify(record.details),
        diagnostics ? JSON.stringify(diagnostics) : null,
        diagnostics ? 'available' : 'disabled',
        record.outcome ?? (record.success ? 'success' : 'failed'),
        record.batchId ?? null,
        record.method ?? null,
        record.errorCode ?? null,
      );
    if (diagnostics) {
      this.db
        .prepare(
          `UPDATE verification_history SET diagnostics_json = NULL, diagnostics_status = 'expired'
        WHERE id IN (SELECT id FROM verification_history WHERE diagnostics_json IS NOT NULL
          ORDER BY id DESC LIMIT -1 OFFSET ?)`,
        )
        .run(maxDiagnostics);
    }
  }

  getDiagnosticsStatus(
    listenerId: string,
    id: number,
  ): DiagnosticStatus | undefined {
    const row = this.db
      .prepare(
        'SELECT diagnostics_status AS status FROM verification_history WHERE listener_id = ? AND id = ?',
      )
      .get(listenerId, id) as { status: DiagnosticStatus } | undefined;
    return row?.status;
  }

  pruneDiagnostics(retentionDays: number, maxRecords = 100): void {
    this.db
      .prepare(
        `UPDATE verification_history SET diagnostics_json = NULL, diagnostics_status = 'expired'
      WHERE diagnostics_json IS NOT NULL AND timestamp < ?`,
      )
      .run(new Date(Date.now() - retentionDays * 86400000).toISOString());
    this.db
      .prepare(
        `UPDATE verification_history SET diagnostics_json = NULL, diagnostics_status = 'expired'
      WHERE id IN (SELECT id FROM verification_history WHERE diagnostics_json IS NOT NULL
        ORDER BY id DESC LIMIT -1 OFFSET ?)`,
      )
      .run(maxRecords);
  }

  getDiagnostics(
    listenerId: string,
    id: number,
  ): VerificationDiagnostics | null | undefined {
    const row = this.db
      .prepare(
        'SELECT diagnostics_json AS diagnosticsJson FROM verification_history WHERE listener_id = ? AND id = ?',
      )
      .get(listenerId, id) as { diagnosticsJson: string | null } | undefined;
    if (!row) {
      return undefined;
    }
    return row.diagnosticsJson === null
      ? null
      : (JSON.parse(row.diagnosticsJson) as VerificationDiagnostics);
  }

  recordProviderHealth(
    endpointId: string,
    listenerId: string,
    latencyMs: number | null,
    error: string | null,
  ): void {
    this.db
      .prepare(
        `INSERT INTO provider_health(
          endpoint_id, listener_id, last_success_at, last_error, last_latency_ms
        ) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(endpoint_id) DO UPDATE SET
          listener_id=excluded.listener_id,
          last_success_at=excluded.last_success_at,
          last_error=excluded.last_error,
          last_latency_ms=excluded.last_latency_ms`,
      )
      .run(
        endpointId,
        listenerId,
        error ? null : new Date().toISOString(),
        error,
        latencyMs,
      );
  }

  getProviderHealth(listenerId: string): Array<{
    endpointId: string;
    lastSuccessAt: string | null;
    lastError: string | null;
    lastLatencyMs: number | null;
  }> {
    return this.db
      .prepare(
        `SELECT endpoint_id AS endpointId, last_success_at AS lastSuccessAt,
            last_error AS lastError, last_latency_ms AS lastLatencyMs
           FROM provider_health WHERE listener_id = ?`,
      )
      .all(listenerId) as Array<{
      endpointId: string;
      lastSuccessAt: string | null;
      lastError: string | null;
      lastLatencyMs: number | null;
    }>;
  }

  getHistory(listenerId: string, limit: number): VerificationRecord[] {
    return this.db
      .prepare(
        `SELECT id, listener_id AS listenerId, timestamp, success,
          agreeing_providers AS agreeingProviders,
          total_providers AS totalProviders, duration_ms AS durationMs,
          timed_out_providers AS timedOutProviders, disagreements,
          details_json AS detailsJson, outcome, batch_id AS batchId, method, error_code AS errorCode
         FROM verification_history WHERE listener_id = ?
         ORDER BY id DESC LIMIT ?`,
      )
      .all(listenerId, limit)
      .map((row) => {
        const { detailsJson, ...rest } = row as Omit<
          VerificationRecord,
          'success' | 'details'
        > & {
          success: number;
          detailsJson: string | null;
        };
        return {
          ...rest,
          success: Boolean(rest.success),
          details: detailsJson === null ? null : JSON.parse(detailsJson),
        };
      });
  }

  getHistoryCounts(
    listenerId: string,
    limit: number,
  ): {
    successfulVerifications: number;
    failedVerifications: number;
  } {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(success = 1), 0) AS successfulVerifications,
              COALESCE(SUM(success = 0 AND (outcome IS NULL OR outcome != 'rejected')), 0) AS failedVerifications
       FROM (SELECT success, outcome FROM verification_history
             WHERE listener_id = ? ORDER BY id DESC LIMIT ?)`,
      )
      .get(listenerId, limit) as {
      successfulVerifications: number;
      failedVerifications: number;
    };
    return row;
  }

  pruneHistory(retentionDays: number): void {
    this.db
      .prepare(`DELETE FROM verification_history WHERE timestamp < ?`)
      .run(new Date(Date.now() - retentionDays * 86400000).toISOString());
  }

  close(): void {
    this.db.close();
  }
}
