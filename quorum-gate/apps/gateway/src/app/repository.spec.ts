import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GatewayRepository } from './repository';
import type { RpcListener } from '@quorum-gate/shared-types';

describe('SQLite repository', () => {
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
        success: false,
        agreeingProviders: 0,
        totalProviders: 0,
        durationMs: 5,
        timedOutProviders: 0,
        disagreements: 0,
      });
      first.close();

      const reopened = new GatewayRepository(path);
      expect(reopened.listListeners()).toEqual([listener]);
      expect(reopened.getHistory('bsc', 10)).toMatchObject([
        { listenerId: 'bsc', success: false, durationMs: 5 },
      ]);
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true });
    }
  });
});
