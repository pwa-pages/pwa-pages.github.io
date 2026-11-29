import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { EventService, EventType, MemoryStorageService, ProcessEventService, ServiceProfile } from '@ergo-tools/service';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/server';
import { GetEventsTool } from '../src/get-events.tool.js';

class TestProcessor extends ProcessEventService {
  run: () => Promise<void> = async () => {};

  constructor() {
    super({ sendEvent: async () => {} }, new MemoryStorageService(), ServiceProfile.MCP);
  }

  override async processEvent(): Promise<void> {
    await this.run();
  }
}

async function setup(t: import('node:test').TestContext, timeout = 1000) {
  const events = new EventService();
  const processor = new TestProcessor();
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  new GetEventsTool(events, processor, timeout).register(server);
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => {
    await client.close();
    await server.close();
  });
  return { events, processor, client };
}

test('returns the final snapshot only after the entire refresh finishes', async (t) => {
  const { events, processor, client } = await setup(t);
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let started = () => {};
  const startedPromise = new Promise<void>((resolve) => { started = resolve; });
  processor.run = async () => {
    await events.sendEventWithData(EventType.EventsChanged, [{ id: 'cached' }]);
    await events.sendEventWithData(EventType.AllEventsAvaialable, 'first-address');
    started();
    await gate;
    await events.sendEventWithData(EventType.EventsChanged, [{ id: 'cached' }, { id: 'new' }]);
  };
  let finished = false;
  const resultPromise = client.callTool({ name: 'get_events', arguments: {} }).then((result) => {
    finished = true;
    return result;
  });
  await startedPromise;
  assert.equal(finished, false);
  release();
  const result = await resultPromise;
  const expected = { events: [{ id: 'cached' }, { id: 'new' }] };
  assert.deepEqual(result.structuredContent, expected);
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(expected) }]);
});

test('returns errors for failed refreshes and missing snapshots', async (t) => {
  const { events, processor, client } = await setup(t);
  const call = () => client.callTool({ name: 'get_events', arguments: {} });
  processor.run = async () => {
    await events.sendEventWithData(EventType.EventsChanged, []);
    throw new Error('bulk download failed');
  };
  const failed = await call();
  assert.equal(failed.isError, true);
  assert.match(JSON.stringify(failed.content), /bulk download failed/);
  processor.run = async () => {};
  const missing = await call();
  assert.equal(missing.isError, true);
  assert.match(JSON.stringify(missing.content), /No valid events snapshot/);
});

test('times out when the refresh does not finish', async (t) => {
  const { processor, client } = await setup(t, 20);
  processor.run = async () => new Promise<void>(() => {});
  const result = await client.callTool({ name: 'get_events', arguments: {} });
  assert.equal(result.isError, true);
  assert.match(JSON.stringify(result.content), /timed out/);
});
