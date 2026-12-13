import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { createApp } from '../apps/gateway/src/app/app';
import { GatewayRepository } from '../apps/gateway/src/app/repository';

function io(): { writeBytes: number; wchar: number } {
  const contents = readFileSync('/proc/self/io', 'utf8');
  const read = (key: string): number => {
    const match = new RegExp(`^${key}: (\\d+)$`, 'm').exec(contents);
    if (!match) {
      throw new Error(`Missing ${key} in /proc/self/io`);
    }
    return Number(match[1]);
  };
  return { writeBytes: read('write_bytes'), wchar: read('wchar') };
}

async function main(): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), 'quorumgate-write-benchmark-'));
  const upstream = createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      response.setHeader('content-type', 'application/json');
      response.end('{"jsonrpc":"2.0","id":1,"result":"0x38"}');
    });
  });
  let repository: GatewayRepository | undefined;
  let app: ReturnType<typeof createApp> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      upstream.once('error', reject);
      upstream.listen(0, '127.0.0.1', resolve);
    });
    const address = upstream.address();
    if (!address || typeof address === 'string') {
      throw new Error('Upstream did not bind');
    }
    repository = new GatewayRepository(join(directory, 'gateway.sqlite'));
    repository.saveListeners([
      {
        id: 'benchmark',
        slug: 'benchmark',
        name: 'Benchmark',
        blockchain: 'bsc',
        enabled: true,
        quorum: 3,
        timeoutMs: 2000,
        endpoints: Array.from({ length: 3 }, (_, index) => ({
          id: `provider-${index}`,
          name: `Provider ${index}`,
          url: `http://127.0.0.1:${address.port}/provider-${index}`,
          enabled: true,
        })),
      },
    ]);
    const gateway = createApp({
      repository,
      config: {
        logLevel: 'silent',
        managementApi: { bearerToken: '', allowPrivateUpstreams: true },
      },
    });
    app = gateway;
    const durations: number[] = [];
    await gateway.ready();
    const before = io();
    const started = performance.now();
    for (let batch = 0; batch < 40; batch++) {
      const target = started + batch * 250;
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, target - performance.now())),
      );
      await Promise.all(
        Array.from({ length: 10 }, async () => {
          const requestStarted = performance.now();
          const response = await gateway.inject({
            method: 'POST',
            url: '/rpc/benchmark',
            payload: {
              jsonrpc: '2.0',
              id: 1,
              method: 'eth_chainId',
              params: [],
            },
          });
          durations.push(performance.now() - requestStarted);
          if (
            response.statusCode !== 200 ||
            response.json().result !== '0x38'
          ) {
            throw new Error(
              `Unexpected RPC response: ${response.statusCode} ${response.body}`,
            );
          }
        }),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const elapsed = (performance.now() - started) / 1000;
    const after = io();
    const hourly = repository.getPersistentPerformance(
      'hourly',
      { listenerId: 'benchmark' },
      {},
      0,
    );
    const daily = repository.getPersistentPerformance(
      'daily',
      { listenerId: 'benchmark' },
      {},
      0,
    );
    if (
      hourly.overview.requestDuration.count !== durations.length ||
      daily.overview.requestDuration.count !== durations.length ||
      hourly.byProvider.length !== 3 ||
      hourly.byProvider.some(
        (provider) => provider.requestCount !== durations.length,
      ) ||
      daily.byProvider.length !== 3 ||
      daily.byProvider.some(
        (provider) => provider.requestCount !== durations.length,
      ) ||
      repository.getProviderHealth('benchmark').length !== 3 ||
      repository.getHistory('benchmark', 1000).length !== durations.length
    ) {
      throw new Error('Monitoring records were dropped or not persisted');
    }
    durations.sort((a, b) => a - b);
    console.log(
      JSON.stringify(
        {
          requests: durations.length,
          seconds: elapsed,
          writeBytes: after.writeBytes - before.writeBytes,
          writeBytesPerSecond: (after.writeBytes - before.writeBytes) / elapsed,
          syscallBytes: after.wchar - before.wchar,
          meanLatencyMs:
            durations.reduce((sum, duration) => sum + duration, 0) /
            durations.length,
          p95LatencyMs: durations[Math.ceil(durations.length * 0.95) - 1],
        },
        null,
        2,
      ),
    );
  } finally {
    try {
      await app?.close();
    } finally {
      repository?.close();
      upstream.closeAllConnections();
      if (upstream.listening) {
        await new Promise<void>((resolve, reject) => {
          upstream.close((error) => (error ? reject(error) : resolve()));
        });
      }
      rmSync(directory, { recursive: true, force: true });
    }
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
