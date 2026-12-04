import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { EventService, EventType } from '@ergo-tools/service';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/server';
import { GetWatcherPerformanceTool } from '../src/get-watcher-performance.tool.js';

test('returns cached performance for the requested supported chain', async (t) => {
  const events = new EventService();
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  new GetWatcherPerformanceTool(events).register(server);
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const call = (chainType: string) => client.callTool({
    name: 'get_watcher_performance', arguments: { chainType },
  });
  assert.equal((await call('unsupported')).isError, true);
  assert.equal((await call('Ergo')).isError, true);
  const ergo = { November: [{ address: { address: 'watcher-1', chainType: 'Ergo' }, reports: 12 }] };
  await events.sendEventWithData(EventType.ReportsChanged, {
    watcherPerformances: { Ergo: ergo, Cardano: { November: [] } },
  });
  const expected = { watcherPerformances: { Ergo: ergo } };
  const result = await call('Ergo');
  assert.deepEqual(result.structuredContent, expected);
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(expected) }]);
  await events.sendEventWithData(EventType.ReportsChanged, { watcherPerformances: {} });
  assert.deepEqual((await call('Ergo')).structuredContent, { watcherPerformances: { Ergo: {} } });
});
