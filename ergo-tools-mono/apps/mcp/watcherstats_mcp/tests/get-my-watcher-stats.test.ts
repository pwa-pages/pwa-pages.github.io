import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  ChainType,
  createServices,
  EventService,
  EventType,
  MemoryStorageService,
  ProcessEventService,
  ServiceProfile,
  type EventPayload,
} from '@ergo-tools/service';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/server';
import { GetMyWatcherStatsTool } from '../src/get-my-watcher-stats.tool.js';

const permit = (address: string, count: number) => ({
  address, wid: `wid-${address}`, chainType: ChainType.Ergo,
  lockedRSN: 100, activeLockedRSN: 20,
  permitCount: count, activePermitCount: 1,
});

test('returns cached permits filtered to requested addresses', async (t) => {
  const events = new EventService();
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  new GetMyWatcherStatsTool(events).register(server);
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const call = (addresses: string[]) => client.callTool({
    name: 'get_my_watcher_stats', arguments: { addresses },
  });
  assert.equal((await call(['a'])).isError, true);
  await events.sendEventWithData(EventType.PermitsChanged, [
    permit('a', 2), permit('b', 3), permit('c', 4),
  ]);
  const expected = [
    { address: 'a', chainType: 'Ergo', permitCount: 2, activePermitCount: 1 },
    { address: 'b', chainType: 'Ergo', permitCount: 3, activePermitCount: 1 },
  ];
  const result = await call([' a ', 'b']);
  assert.deepEqual(result.structuredContent, { permits: expected });
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(expected) }]);
  assert.deepEqual((await call(['missing'])).structuredContent, { permits: [] });
  assert.equal((await call([])).isError, true);
  assert.equal((await call(['  '])).isError, true);
});

test('event processing preserves default error handling and can propagate failures', async () => {
  const processor = new ProcessEventService(
    { sendEvent: async () => {} }, new MemoryStorageService(), ServiceProfile.MCP,
  );
  const event = { type: EventType.MyWatcherStatsRequested };
  await assert.doesNotReject(processor.processEvent(event));
  await assert.rejects(processor.processEvent(event, { throwOnError: true }));
});

test('processor emits completion after the final snapshot in all refresh paths', async () => {
  for (const scenario of ['no permits', 'unchanged chains', 'changed chains'] as const) {
    const sent: EventPayload<unknown>[] = [];
    const sender = { sendEvent: async <T>(event: EventPayload<T>) => { sent.push(event); } };
    const storage = new MemoryStorageService();
    const processor = new ProcessEventService(sender, storage, ServiceProfile.MCP);
    const services = await createServices(sender, storage, ServiceProfile.MCP);
    processor.services = services;
    let reads = 0;
    const finalPermits = [permit('a', 1), permit('b', 2)];
    services.myWatcherDataService.getAdressPermits = async () => {
      reads++;
      if (reads === 1 && scenario === 'no permits') return [];
      if (reads <= 3 && scenario === 'changed chains') {
        return [{ ...permit('a', 1), chainType: ChainType.Cardano }];
      }
      return finalPermits;
    };
    const downloadedChains: string[] = [];
    services.permitsDataService.downloadOpenBoxes = async (chain) => { downloadedChains.push(chain); };
    processor.downloadForChainPermitAddresses = async () => {};
    processor.downloadForActivePermitAddresses = async () => {};
    await processor.processEvent({
      type: EventType.MyWatcherStatsRequested,
      data: { addresses: ['a', 'b'] },
    }, { throwOnError: true });
    assert.deepEqual(sent.at(-1), {
      type: EventType.MyWatcherStatsRequestFinished, data: ['a', 'b'],
    });
    assert.equal(sent.at(-2)?.type, EventType.PermitsChanged);
    assert.deepEqual(sent.at(-2)?.data, finalPermits);
    assert.deepEqual(downloadedChains, scenario === 'changed chains'
      ? [ChainType.Cardano, ChainType.Ergo]
      : [ChainType.Ergo]);
  }
});
