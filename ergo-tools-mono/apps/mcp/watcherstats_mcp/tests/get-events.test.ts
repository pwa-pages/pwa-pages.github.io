import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createServices, DownloadService, EventService, EventType, MemoryStorageService, ProcessEventService, ServiceProfile } from '@ergo-tools/service';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/server';
import { GetEventsTool } from '../src/get-events.tool.js';

async function setup(t: import('node:test').TestContext) {
  const events = new EventService();
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  new GetEventsTool(events).register(server);
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => {
    await client.close();
    await server.close();
  });
  return { events, client };
}

test('returns cached snapshots without waiting for completion', async (t) => {
  const { events, client } = await setup(t);
  const call = () => client.callTool({ name: 'get_events', arguments: {} });
  const missing = await call();
  assert.equal(missing.isError, true);
  await events.sendEventWithData(EventType.EventsChanged, [{ id: 'cached', amount: 1 }]);
  assert.deepEqual((await call()).structuredContent, { events: [{ amount: 1 }] });
  await events.sendEventWithData(EventType.EventsChanged, []);
  assert.deepEqual((await call()).structuredContent, { events: [] });
});

test('outages do not publish empty events and the tool recovers', async (t) => {
  const { events, client } = await setup(t);
  t.mock.method(console, 'error', () => {});
  const sender = { sendEvent: async <T>(event: { type: EventType; data?: T }) => {
    await events.sendEventWithData(event.type, event.data as object);
  } };
  const storage = new MemoryStorageService();
  const processor = new ProcessEventService(sender, storage, ServiceProfile.MCP);
  const services = await createServices(sender, storage, ServiceProfile.MCP);
  processor.services = services;
  const download = new DownloadService(storage);
  services.eventsDataService.getData = async () => [];
  services.downloadEventsService.downloadForAddress = async () => {
    await download.download('https://example.test/events');
    return null;
  };
  const call = () => client.callTool({ name: 'get_events', arguments: {} });

  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  await assert.rejects(processor.processEvent({ type: EventType.EventsRequested }, { throwOnError: true }), /Failed to download events/);
  assert.equal((await call()).isError, true);

  fetchMock.mock.mockImplementation(async () => { throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); });
  await assert.rejects(processor.processEvent({ type: EventType.EventsRequested }, { throwOnError: true }), /Failed to download events/);
  assert.equal((await call()).isError, true);

  await events.sendEventWithData(EventType.EventsChanged, [{ id: 'cached', amount: 5 }]);
  await assert.rejects(processor.processEvent({ type: EventType.EventsRequested }, { throwOnError: true }), /Failed to download events/);
  assert.deepEqual((await call()).structuredContent, { events: [{ amount: 5 }] });

  fetchMock.mock.mockImplementation(async () => Response.json({ ok: true }));
  await processor.processEvent({ type: EventType.EventsRequested }, { throwOnError: true });
  assert.deepEqual((await call()).structuredContent, { events: [] });
});

test('sorts each amount, fee, and date field in either direction without mutating the snapshot', async (t) => {
  const { events, client } = await setup(t);
  const snapshot = [
    { id: 'a', marker: 'a', amount: 10, amountUSD: 2, amountEUR: 30, bridgeFee: 4, networkFee: 7, date: new Date('2024-01-03T00:00:00Z') },
    { id: 'b', marker: 'b', amount: 2, amountUSD: 10, amountEUR: 1, bridgeFee: 9, networkFee: 4, date: '2024-01-01T00:00:00Z' },
    { id: 'c', marker: 'c', amount: 10, amountUSD: 1, amountEUR: 20, bridgeFee: 1, networkFee: 5, date: new Date('2024-01-02T00:00:00Z') },
  ];
  await events.sendEventWithData(EventType.EventsChanged, snapshot);
  const expected: Record<string, string[]> = {
    amount: ['b', 'a', 'c'],
    amountUSD: ['c', 'a', 'b'],
    amountEUR: ['b', 'c', 'a'],
    bridgeFee: ['c', 'a', 'b'],
    networkFee: ['b', 'c', 'a'],
    date: ['b', 'c', 'a'],
  };
  for (const [sortBy, ascending] of Object.entries(expected)) {
    for (const sortOrder of ['asc', 'desc']) {
      const result = await client.callTool({ name: 'get_events', arguments: { sortBy, sortOrder } });
      assert.equal(result.isError, undefined);
      const content = result.structuredContent;
      assert.ok(content && typeof content === 'object' && 'events' in content && Array.isArray(content.events));
      const descending = sortBy === 'amount' ? ['a', 'c', 'b'] : [...ascending].reverse();
      assert.deepEqual(content.events.map((event) => event.marker), sortOrder === 'asc' ? ascending : descending);
    }
  }
  const defaultOrder = await client.callTool({ name: 'get_events', arguments: {} });
  const content = defaultOrder.structuredContent;
  assert.ok(content && typeof content === 'object' && 'events' in content && Array.isArray(content.events));
  assert.deepEqual(content.events.map((event) => event.marker), ['a', 'b', 'c']);
  assert.deepEqual(snapshot.map((event) => event.id), ['a', 'b', 'c']);
});

test('sorts null amount and fee fields last in either direction', async (t) => {
  const { events, client } = await setup(t);
  const snapshot = [
    { id: 'null', marker: 'null', amount: null, amountUSD: null, amountEUR: null, bridgeFee: null, networkFee: null },
    { id: 'low', marker: 'low', amount: 1, amountUSD: 1, amountEUR: 1, bridgeFee: 1, networkFee: 1 },
    { id: 'high', marker: 'high', amount: 2, amountUSD: 2, amountEUR: 2, bridgeFee: 2, networkFee: 2 },
  ];
  await events.sendEventWithData(EventType.EventsChanged, snapshot);

  for (const sortBy of ['amount', 'amountUSD', 'amountEUR', 'bridgeFee', 'networkFee']) {
    for (const sortOrder of ['asc', 'desc']) {
      const result = await client.callTool({ name: 'get_events', arguments: { sortBy, sortOrder } });
      assert.equal(result.isError, undefined);
      const content = result.structuredContent;
      assert.ok(content && typeof content === 'object' && 'events' in content && Array.isArray(content.events));
      const expected = sortOrder === 'asc' ? ['low', 'high', 'null'] : ['high', 'low', 'null'];
      assert.deepEqual(content.events.map((event) => event.marker), expected);
    }
  }
});

test('paginates after sorting and reports page boundaries', async (t) => {
  const { events, client } = await setup(t);
  await events.sendEventWithData(EventType.EventsChanged, [
    { id: 'a', amount: 3 },
    { id: 'b', amount: 1 },
    { id: 'c', amount: 2 },
  ]);
  const call = (arguments_: Record<string, unknown>) => client.callTool({ name: 'get_events', arguments: arguments_ });
  const first = await call({ sortBy: 'amount', limit: 2 });
  assert.deepEqual(first.structuredContent, {
    events: [{ amount: 1 }, { amount: 2 }],
    pagination: { total: 3, offset: 0, limit: 2, hasMore: true },
  });
  assert.deepEqual(first.content, [{ type: 'text', text: JSON.stringify(first.structuredContent) }]);
  const last = await call({ sortBy: 'amount', offset: 2, limit: 2 });
  assert.deepEqual(last.structuredContent, {
    events: [{ amount: 3 }],
    pagination: { total: 3, offset: 2, limit: 2, hasMore: false },
  });
  const beyond = await call({ offset: 5 });
  assert.deepEqual(beyond.structuredContent, {
    events: [],
    pagination: { total: 3, offset: 5, limit: null, hasMore: false },
  });
  const remaining = await call({ offset: 1 });
  assert.deepEqual(remaining.structuredContent, {
    events: [{ amount: 1 }, { amount: 2 }],
    pagination: { total: 3, offset: 1, limit: null, hasMore: false },
  });
});

test('omits private event identifiers and address/token fields from both response formats', async (t) => {
  const { events, client } = await setup(t);
  await events.sendEventWithData(EventType.EventsChanged, [{
    id: 'event-id',
    sourceAddress: 'source-address',
    destinationAddress: 'destination-address',
    sourceTokenId: 'source-token',
    destinationTokenId: 'destination-token',
    amount: 10,
    date: '2024-01-01T00:00:00Z',
  }]);

  const result = await client.callTool({ name: 'get_events', arguments: {} });
  const expected = {
    events: [{ amount: 10, date: '2024-01-01T00:00:00Z' }],
  };
  assert.deepEqual(result.structuredContent, expected);
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(expected) }]);
});

test('validates sort and pagination parameters and rejects invalid sort values', async (t) => {
  const { events, client } = await setup(t);
  await events.sendEventWithData(EventType.EventsChanged, [{ id: 'bad', amount: NaN, date: 'not a date' }]);
  for (const arguments_ of [
    { sortBy: 'unknown' }, { sortOrder: 'up' }, { sortOrder: 'desc' },
    { offset: -1 }, { offset: 0.5 }, { limit: 0 }, { limit: Number.MAX_SAFE_INTEGER + 1 },
    { sortBy: 'amount' }, { sortBy: 'date' },
  ]) {
    const result = await client.callTool({ name: 'get_events', arguments: arguments_ });
    assert.equal(result.isError, true, JSON.stringify(arguments_));
  }
});
