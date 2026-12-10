import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  RpcListener,
  VerificationRecord,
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
  ];

  constructor(databasePath: string) {
    if (databasePath !== ':memory:')
      mkdirSync(dirname(databasePath), { recursive: true });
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

  recordVerification(record: Omit<VerificationRecord, 'id'>): void {
    this.db
      .prepare(
        `INSERT INTO verification_history(
          listener_id, timestamp, success, agreeing_providers, total_providers,
          duration_ms, timed_out_providers, disagreements
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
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
      );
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
          timed_out_providers AS timedOutProviders, disagreements
         FROM verification_history WHERE listener_id = ?
         ORDER BY id DESC LIMIT ?`,
      )
      .all(listenerId, limit)
      .map((row) => ({
        ...(row as Omit<VerificationRecord, 'success'> & {
          success: number;
        }),
        success: Boolean((row as { success: number }).success),
      }));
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
