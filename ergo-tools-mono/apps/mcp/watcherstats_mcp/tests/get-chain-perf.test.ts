import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { EventService, EventType } from '@ergo-tools/service';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/server';
import { ChainPerfStatsTool } from '../src/get-chain-perf.tool.js';

test('returns the latest cached chain performance snapshot', async (t) => {
  const events = new EventService();
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  new ChainPerfStatsTool(events).register(server);
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const call = () => client.callTool({ name: 'get_chain_perf', arguments: {} });
  assert.equal((await call()).isError, true);
  const snapshot = { Ergo: { chart: 2 }, Cardano: { chart: 0 } };
  await events.sendEventWithData(EventType.ChainPerfChartChanged, snapshot);
  const result = await call();
  assert.deepEqual(result.structuredContent, snapshot);
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(snapshot) }]);
});
