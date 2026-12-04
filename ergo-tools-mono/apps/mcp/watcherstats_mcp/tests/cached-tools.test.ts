import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { EventService, EventType } from '@ergo-tools/service';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/server';
import { GetAddressStatisticsTool } from '../src/get-address-statistics.tool.js';
import { ChainPerfStatsTool } from '../src/get-chain-perf.tool.js';
import { GetEventsTool } from '../src/get-events.tool.js';
import { GetMyWatcherStatsTool } from '../src/get-my-watcher-stats.tool.js';
import { GetWatcherPerformanceTool } from '../src/get-watcher-performance.tool.js';
import { GetWatchersStatsTool } from '../src/get-watchers-stats.tool.js';

test('all tools return the latest cached snapshots without completion events', async (t) => {
  const events = new EventService();
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  new GetAddressStatisticsTool(events).register(server);
  new ChainPerfStatsTool(events).register(server);
  new GetEventsTool(events).register(server);
  new GetMyWatcherStatsTool(events).register(server);
  new GetWatcherPerformanceTool(events).register(server);
  new GetWatchersStatsTool(events).register(server);
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => {
    await client.close();
    await server.close();
  });

  const calls = [
    { name: 'get_address_statistics', arguments: { address: 'a' } },
    { name: 'get_chain_perf', arguments: {} },
    { name: 'get_events', arguments: {} },
    { name: 'get_my_watcher_stats', arguments: { addresses: ['a'] } },
    { name: 'get_watcher_performance', arguments: { chainType: 'Ergo' } },
    { name: 'get_watchers_stats', arguments: {} },
  ];
  for (const call of calls) {
    const result = await client.callTool(call);
    assert.equal(result.isError, true, call.name);
    assert.match(JSON.stringify(result.content), /not available yet/, call.name);
  }

  await events.sendEventWithData(EventType.InputsChanged, [
    { outputAddress: 'a', inputDate: new Date('2025-01-02T00:00:00Z'), amount: 2 },
    { outputAddress: 'b', inputDate: new Date('2025-01-03T00:00:00Z'), amount: 3 },
  ]);
  await events.sendEventWithData(EventType.ChainPerfChartChanged, { Ergo: { chart: 5 } });
  await events.sendEventWithData(EventType.EventsChanged, [
    { id: 'one', amount: 5 }, { id: 'two', amount: 2 },
  ]);
  await events.sendEventWithData(EventType.PermitsChanged, [
    { address: 'a', chainType: 'Ergo', permitCount: 2, activePermitCount: 1 },
    { address: 'b', chainType: 'Ergo', permitCount: 3, activePermitCount: 2 },
  ]);
  await events.sendEventWithData(EventType.ReportsChanged, {
    watcherPerformances: { Ergo: { January: [] } },
  });
  await events.sendEventWithData(EventType.WatchersStatsChanged, { totalWatcherCount: 7 });

  const expected = [
    { rewards: [{ inputDate: '2025-01-02T00:00:00.000Z', amount: 2 }] },
    { Ergo: { chart: 5 } },
    { events: [{ amount: 5 }, { amount: 2 }] },
    { permits: [{ address: 'a', chainType: 'Ergo', permitCount: 2, activePermitCount: 1 }] },
    { watcherPerformances: { Ergo: { January: [] } } },
    { totalWatcherCount: 7 },
  ];
  for (const [index, call] of calls.entries()) {
    assert.deepEqual((await client.callTool(call)).structuredContent, expected[index], call.name);
  }

  await events.sendEventWithData(EventType.EventsChanged, []);
  await events.sendEventWithData(EventType.PermitsChanged, []);
  await events.sendEventWithData(EventType.WatchersStatsChanged, { totalWatcherCount: 8 });
  assert.deepEqual((await client.callTool(calls[2])).structuredContent, { events: [] });
  assert.deepEqual((await client.callTool(calls[3])).structuredContent, { permits: [] });
  assert.deepEqual((await client.callTool(calls[5])).structuredContent, { totalWatcherCount: 8 });
});
