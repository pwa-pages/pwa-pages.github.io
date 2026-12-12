import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { GatewayRepository } from './repository';
import type { RpcListener } from '@quorum-gate/shared-types';

describe('SQLite repository', () => {
  it('counts only the latest history rows without parsing details', () => {
    const repository = new GatewayRepository(':memory:');
    const record = {
      listenerId: 'test',
      timestamp: new Date().toISOString(),
      success: true,
      agreeingProviders: 1,
      totalProviders: 1,
      durationMs: 1,
      timedOutProviders: 0,
      disagreements: 0,
      details: null,
    };
    for (let index = 0; index < 1001; index++) {
      repository.recordVerification(record);
    }
    repository.recordVerification({
      ...record,
      success: false,
      outcome: 'failed',
    });
    repository.recordVerification({
      ...record,
      success: false,
      outcome: 'rejected',
    });
    repository.recordVerification({ ...record, listenerId: 'other' });
    expect(repository.getHistoryCounts('test', 1000)).toEqual({
      successfulVerifications: 998,
      failedVerifications: 1,
    });
    expect(repository.getHistoryCounts('missing', 1000)).toEqual({
      successfulVerifications: 0,
      failedVerifications: 0,
    });
    repository.close();
  });

  it('limits diagnostics independently and prunes them with history', () => {
    const repository = new GatewayRepository(':memory:');
    const record = {
      listenerId: 'test',
      timestamp: new Date().toISOString(),
      success: false,
      agreeingProviders: 0,
      totalProviders: 1,
      durationMs: 1,
      timedOutProviders: 0,
      disagreements: 0,
      details: null,
    };
    for (let i = 0; i < 101; i++) {
      repository.recordVerification(record, { endpoints: [] });
    }
    expect(repository.getDiagnostics('test', 1)).toBeNull();
    expect(repository.getDiagnosticsStatus('test', 1)).toBe('expired');
    expect(repository.getDiagnostics('test', 2)).toEqual({ endpoints: [] });
    expect(repository.getDiagnostics('other', 2)).toBeUndefined();
    repository.recordVerification(
      { ...record, timestamp: '2000-01-01T00:00:00.000Z' },
      { endpoints: [] },
    );
    repository.pruneHistory(1);
    expect(repository.getDiagnostics('test', 102)).toBeUndefined();
    repository.close();
  });
  it('expires diagnostics independently of history using the configured age and count', () => {
    const repository = new GatewayRepository(':memory:');
    const record = {
      listenerId: 'test',
      timestamp: new Date().toISOString(),
      success: true,
      agreeingProviders: 1,
      totalProviders: 1,
      durationMs: 1,
      timedOutProviders: 0,
      disagreements: 0,
      details: null,
    };
    repository.recordVerification(
      { ...record, timestamp: '2000-01-01T00:00:00.000Z' },
      { endpoints: [] },
      10,
    );
    repository.recordVerification(record, { endpoints: [] }, 10);
    repository.recordVerification(record, { endpoints: [] }, 10);
    repository.pruneDiagnostics(1, 1);
    expect(
      [1, 2, 3].map((id) => repository.getDiagnosticsStatus('test', id)),
    ).toEqual(['expired', 'expired', 'available']);
    expect(repository.getHistory('test', 10)).toHaveLength(3);
    repository.recordVerification(record);
    expect(repository.getDiagnosticsStatus('test', 4)).toBe('disabled');
    repository.close();
  });
  it('repairs historical disagreement counts without inventing diagnostic status', () => {
    const directory = mkdtempSync(join(tmpdir(), 'quorumgate-disagreements-'));
    const path = join(directory, 'gateway.sqlite');
    try {
      const repository = new GatewayRepository(path);
      repository.recordVerification({
        listenerId: 'legacy',
        timestamp: new Date().toISOString(),
        success: false,
        agreeingProviders: 2,
        totalProviders: 3,
        durationMs: 1,
        timedOutProviders: 0,
        disagreements: 0,
        details: {
          groups: [
            { endpointIds: ['a', 'b'], count: 2 },
            { endpointIds: ['c'], count: 1 },
          ],
          outcomes: [],
        },
      });
      repository.close();
      const database = new DatabaseSync(path);
      database.exec(`DROP INDEX verification_history_diagnostics_id;
        DROP INDEX verification_history_listener_id;
        DELETE FROM schema_migrations WHERE version >= 5;
        ALTER TABLE verification_history DROP COLUMN outcome;
        ALTER TABLE verification_history DROP COLUMN batch_id;
        ALTER TABLE verification_history DROP COLUMN method;
        ALTER TABLE verification_history DROP COLUMN error_code;
        UPDATE verification_history SET diagnostics_status = 'missing';`);
      database.close();
      const migrated = new GatewayRepository(path);
      expect(migrated.getHistory('legacy', 1)[0].disagreements).toBe(1);
      expect(migrated.getDiagnosticsStatus('legacy', 1)).toBe('missing');
      migrated.close();
    } finally {
      rmSync(directory, { recursive: true });
    }
  });
  it('migrates version 1 listeners and preserves credentials, states and historical records', () => {
    const directory = mkdtempSync(join(tmpdir(), 'quorumgate-migration-'));
    const path = join(directory, 'gateway.sqlite');
    const legacy = {
      id: 'legacy',
      slug: 'legacy',
      name: 'Legacy',
      blockchain: 'bsc',
      enabled: true,
      quorum: 1,
      timeoutMs: 2000,
      endpoints: [
        {
          id: 'a',
          name: 'A',
          url: 'https://a.example',
          enabled: true,
          role: 'primary',
          authentication: { type: 'bearer', token: 'secret' },
        },
        {
          id: 'b',
          name: 'B',
          url: 'https://b.example',
          enabled: true,
          role: 'validator',
        },
        {
          id: 'c',
          name: 'C',
          url: 'https://c.example',
          enabled: false,
          role: 'validator',
        },
      ],
    };
    try {
      const old = new DatabaseSync(path);
      old.exec(`CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY);
        INSERT INTO schema_migrations VALUES (1);
        CREATE TABLE listeners (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, config_json TEXT NOT NULL);
        CREATE TABLE provider_health (endpoint_id TEXT PRIMARY KEY, listener_id TEXT NOT NULL, last_success_at TEXT, last_error TEXT, last_latency_ms REAL);
        CREATE TABLE verification_history (id INTEGER PRIMARY KEY AUTOINCREMENT, listener_id TEXT NOT NULL, timestamp TEXT NOT NULL, success INTEGER NOT NULL, agreeing_providers INTEGER NOT NULL, total_providers INTEGER NOT NULL, duration_ms REAL NOT NULL, timed_out_providers INTEGER NOT NULL, disagreements INTEGER NOT NULL);
        INSERT INTO verification_history(listener_id,timestamp,success,agreeing_providers,total_providers,duration_ms,timed_out_providers,disagreements) VALUES ('legacy','2026-01-01',1,1,2,10,0,1);`);
      old
        .prepare('INSERT INTO listeners VALUES (?, ?, ?)')
        .run(legacy.id, legacy.slug, JSON.stringify(legacy));
      old.close();
      const migrated = new GatewayRepository(path);
      expect(migrated.listListeners()).toEqual([
        {
          ...legacy,
          endpoints: legacy.endpoints.map((endpoint) =>
            Object.fromEntries(
              Object.entries(endpoint).filter(([key]) => key !== 'role'),
            ),
          ),
        },
      ]);
      expect(migrated.getHistory('legacy', 10)[0]).toMatchObject({
        success: true,
        details: null,
        disagreements: 1,
      });
      migrated.close();
      const reopened = new GatewayRepository(path);
      expect(
        reopened.listListeners()[0].endpoints[0].authentication?.token,
      ).toBe('secret');
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it('persists listener configurations and monitoring records across restarts', () => {
    const directory = mkdtempSync(join(tmpdir(), 'quorumgate-db-'));
    const path = join(directory, 'gateway.sqlite');
    const listener: RpcListener = {
      id: 'bsc',
      slug: 'bsc',
      name: 'BSC',
      blockchain: 'bsc',
      enabled: false,
      quorum: 1,
      timeoutMs: 10000,
      endpoints: [],
    };
    try {
      const first = new GatewayRepository(path);
      first.saveListeners([listener]);
      first.recordVerification({
        listenerId: 'bsc',
        timestamp: new Date().toISOString(),
        success: true,
        agreeingProviders: 1,
        totalProviders: 1,
        durationMs: 5,
        timedOutProviders: 0,
        disagreements: 0,
        details: {
          groups: [{ endpointIds: ['a'], count: 1 }],
          outcomes: [
            {
              endpointId: 'a',
              endpointName: 'Original name',
              status: 'matching',
            },
          ],
          agreedResponse: '{"result":"0x1"}',
        },
      });
      first.close();

      const reopened = new GatewayRepository(path);
      expect(reopened.listListeners()).toEqual([listener]);
      expect(reopened.getHistory('bsc', 10)).toMatchObject([
        {
          listenerId: 'bsc',
          success: true,
          durationMs: 5,
          details: {
            agreedResponse: '{"result":"0x1"}',
            outcomes: [
              {
                endpointId: 'a',
                endpointName: 'Original name',
                status: 'matching',
              },
            ],
          },
        },
      ]);
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true });
    }
  });
});
