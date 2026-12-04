import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  EventService,
  EventType,
  WatchersStats,
} from '@ergo-tools/service';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/server';
import { GetWatchersStatsTool } from '../src/get-watchers-stats.tool.js';

test('returns the latest cached watcher stats without waiting for a refresh', async (t) => {
  const events = new EventService();
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  new GetWatchersStatsTool(events).register(server);
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => {
    await client.close();
    await server.close();
  });

  const unavailable = await client.callTool({
    name: 'get_watchers_stats',
    arguments: {},
  });
  assert.equal(unavailable.isError, true);

  const stats = new WatchersStats();
  await events.sendEventWithData(EventType.WatchersStatsChanged, stats);
  const result = await client.callTool({
    name: 'get_watchers_stats',
    arguments: {},
  });
  assert.deepEqual(result.structuredContent, JSON.parse(JSON.stringify(stats)));
  const updated = new WatchersStats();
  updated.totalWatcherCount = 5;
  await events.sendEventWithData(EventType.WatchersStatsChanged, updated);
  const latest = await client.callTool({ name: 'get_watchers_stats', arguments: {} });
  assert.deepEqual(latest.structuredContent, JSON.parse(JSON.stringify(updated)));
});
