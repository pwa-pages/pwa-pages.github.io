import assert from 'node:assert/strict';
import test from 'node:test';
import { ChainType, hotWalletAddress, permitBulkAddresses } from '../src/lib/chain.service.ts';
import { rs_EventStoreName, UrlAction } from '../src/lib/constants.ts';
import { EventType } from '../src/lib/models.ts';
import { ProcessEventService, ServiceProfile } from '../src/lib/process.event.service.ts';
import { createServices } from '../src/lib/service.factory.ts';
import { TransactionDownloadService } from '../src/lib/transaction.download.service.ts';

const bulkAddresses = [...new Set(Object.values(permitBulkAddresses).filter(Boolean))];

test('events request publishes cached data and refreshes all active bulk addresses', async () => {
  const notifications = [];
  const sender = { async sendEvent(event) { notifications.push(event); } };
  const storage = {};
  const processor = new ProcessEventService(sender, storage, ServiceProfile.MCP);
  const services = await createServices(sender, storage, ServiceProfile.MCP);
  processor.services = services;

  const cached = [{ id: 'cached' }];
  const events = [...cached];
  const downloaded = [];
  services.eventsDataService.getData = async () => [...events];
  services.downloadEventsService.downloadForAddress = async (address, action, callback, options) => {
    assert.ok(bulkAddresses.includes(address));
    assert.equal(action, UrlAction.PermitBulkTransactions);
    assert.equal(options.throwOnError, true);
    downloaded.push(address);
    events.push({ id: address });
    await callback();
    return null;
  };

  await processor.processEvent({ type: EventType.EventsRequested }, { throwOnError: true });

  assert.deepEqual(downloaded, bulkAddresses);
  assert.deepEqual(notifications[0], { type: EventType.EventsChanged, data: cached });
  assert.deepEqual(notifications.at(-1), { type: EventType.EventsChanged, data: events });
  const count = notifications.length;
  await processor.processEvent({ type: EventType.EventsChanged, data: events }, { throwOnError: true });
  assert.equal(notifications.length, count);
});

test('events request publishes events parsed and stored by the real download service', async () => {
  const stores = new Map([[rs_EventStoreName, new Map([['cached', { id: 'cached' }]])]]);
  const storage = {
    async getData(store) { return [...(stores.get(store)?.values() ?? [])]; },
    async getDataById(store, id) { return stores.get(store)?.get(id) ?? null; },
    async addData(store, data, key) {
      if (!stores.has(store)) stores.set(store, new Map());
      for (const item of data) stores.get(store).set(key ?? item.id, item);
    },
  };
  const notifications = [];
  const sender = { async sendEvent(event) { notifications.push(event); } };
  const processor = new ProcessEventService(sender, storage, ServiceProfile.MCP);
  processor.services = await createServices(sender, storage, ServiceProfile.MCP);
  processor.services.downloadEventsService.downloadTransactions = async (address, offset, _limit, action) => {
    assert.ok(bulkAddresses.includes(address));
    assert.equal(offset, 0);
    assert.equal(action, UrlAction.PermitBulkTransactions);
    return {
      transactions: [{
        id: address,
        timestamp: Date.now(),
        inputs: [{
          address,
          additionalRegisters: {
            R5: { value: { data: ['source', 'a', 'b', 'from', 'to', 1, 2, 3, 'token-a', 'token-b', 'block', 4] } },
          },
        }],
        outputs: [{
          address: hotWalletAddress,
          boxId: 'box',
        }],
      }],
      total: 1,
      items: [],
    };
  };

  await processor.processEvent({ type: EventType.EventsRequested }, { throwOnError: true });

  const updates = notifications.filter(({ type }) => type === EventType.EventsChanged);
  assert.deepEqual(updates[0].data.map(({ id }) => id), ['cached']);
  assert.deepEqual(new Set(updates.at(-1).data.map(({ id }) => id)), new Set(['cached', ...bulkAddresses]));
  assert.equal(updates.at(-1).data[1].sourceTxId, 'source');
});

test('events request propagates failures after all address downloads settle', async () => {
  const sender = { async sendEvent() {} };
  const processor = new ProcessEventService(sender, {}, ServiceProfile.MCP);
  const services = await createServices(sender, {}, ServiceProfile.MCP);
  processor.services = services;
  services.eventsDataService.getData = async () => [];
  let completed = 0;
  services.downloadEventsService.downloadForAddress = async (address) => {
    if (address === bulkAddresses[0]) throw new Error('download failed');
    await new Promise((resolve) => setTimeout(resolve, 5));
    completed++;
  };
  await assert.rejects(
    processor.processEvent({ type: EventType.EventsRequested }, { throwOnError: true }),
    /Failed to download events/,
  );
  assert.equal(completed, bulkAddresses.length - 1);
});

test('events request handles duplicate and missing configured bulk addresses', async () => {
  const original = { ...permitBulkAddresses };
  try {
    for (const chain of Object.keys(permitBulkAddresses)) permitBulkAddresses[chain] = null;
    permitBulkAddresses[ChainType.Bitcoin] = 'shared-address';
    permitBulkAddresses[ChainType.Cardano] = 'shared-address';
    const sent = [];
    const sender = { async sendEvent(event) { sent.push(event); } };
    const processor = new ProcessEventService(sender, {}, ServiceProfile.MCP);
    const services = await createServices(sender, {}, ServiceProfile.MCP);
    processor.services = services;
    services.eventsDataService.getData = async () => [];
    const addresses = [];
    services.downloadEventsService.downloadForAddress = async (address) => { addresses.push(address); };
    await processor.processEvent({ type: EventType.EventsRequested }, { throwOnError: true });
    assert.deepEqual(addresses, ['shared-address']);
    permitBulkAddresses[ChainType.Bitcoin] = null;
    permitBulkAddresses[ChainType.Cardano] = null;
    await processor.processEvent({ type: EventType.EventsRequested }, { throwOnError: true });
    assert.deepEqual(addresses, ['shared-address']);
    assert.deepEqual(sent.at(-1), { type: EventType.EventsChanged, data: [] });
  } finally {
    Object.assign(permitBulkAddresses, original);
  }
});

test('event download propagates transaction failures when requested', async () => {
  const dataService = { async purgeData() {} };
  const download = new TransactionDownloadService(1, 1, dataService, null, null);
  download.downloadTransactions = async () => { throw new Error('explorer unavailable'); };
  await assert.rejects(
    download.downloadForAddress(bulkAddresses[0], UrlAction.PermitBulkTransactions, undefined, { throwOnError: true }),
    /explorer unavailable/,
  );
});

test('event download propagates failures from subsequent pages', async () => {
  const dataService = {
    async getExistingData() { return null; },
    async addData() {},
    async purgeData() {},
  };
  const download = new TransactionDownloadService(1, 1, dataService, null, null);
  let calls = 0;
  download.downloadTransactions = async () => {
    if (++calls > 1) throw new Error('page failed');
    return { transactions: [{ id: 'first', timestamp: Date.now() }], total: 1, items: [] };
  };
  await assert.rejects(
    download.downloadForAddress(bulkAddresses[0], UrlAction.PermitBulkTransactions, undefined, { throwOnError: true }),
    /page failed/,
  );
});

test('transaction download invokes its callback for every downloaded page', async () => {
  const pages = [];
  const dataService = {
    async getExistingData() { return null; },
    async addData(_address, transactions) { pages.push(transactions[0]?.id); },
    async getData() { return pages; },
    async allDataAvailable() {},
    async purgeData() {},
    getMaxDownloadDateDifference() { return 60_000; },
  };
  const download = new TransactionDownloadService(1, 1, dataService, null, null);
  download.downloadTransactions = async (_address, offset) => ({
    transactions: offset < 2 ? [{ id: `page-${offset}`, timestamp: Date.now() }] : [],
    total: 2,
    items: [],
  });
  const updates = [];

  await download.downloadForAddress(hotWalletAddress, UrlAction.StatisticsTransactions, async () => {
    updates.push([...pages]);
  });

  assert.deepEqual(updates, [
    ['page-0'],
    ['page-0', 'page-0'],
    ['page-0', 'page-0', 'page-1'],
  ]);
});
