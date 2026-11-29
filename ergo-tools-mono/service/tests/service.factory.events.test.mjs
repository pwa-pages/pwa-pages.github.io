import assert from 'node:assert/strict';
import test from 'node:test';
import { hotWalletAddress, permitBulkAddresses } from '../src/lib/chain.service.ts';
import { rs_DownloadStatusStoreName, rs_EventStoreName, UrlAction } from '../src/lib/constants.ts';
import { EventType } from '../src/lib/models.ts';
import { ServiceProfile } from '../src/lib/process.event.service.ts';
import { createServices } from '../src/lib/service.factory.ts';

test('factory wires event downloads to event data and download status', async () => {
  const stores = new Map();
  const storage = {
    async addData(storeName, data, key) {
      for (const item of data) {
        stores.set(`${storeName}:${key ?? item.id}`, item);
      }
    },
    async getDataById(storeName, id) {
      return stores.get(`${storeName}:${id}`) ?? null;
    },
    async getData(storeName) {
      return [...stores.entries()]
        .filter(([key]) => key.startsWith(`${storeName}:`))
        .map(([, value]) => value);
    },
  };
  const notifications = [];
  const sender = { async sendEvent(event) { notifications.push(event); } };
  const services = await createServices(sender, storage, ServiceProfile.MCP);
  assert.equal(services.downloadEventsService.getDataService(), services.eventsDataService);

  services.downloadEventsService.downloadTransactions = async () => ({
    transactions: [{
      id: 'event-transaction',
      timestamp: 0,
      inputs: [{
        address: Object.values(permitBulkAddresses).find(Boolean),
        additionalRegisters: {
          R5: { value: { data: ['source', 'chain-a', 'chain-b', 'from', 'to', 1, 2, 3, 'token-a', 'token-b', 'block', 4] } },
        },
      }],
      outputs: [{ address: hotWalletAddress, boxId: 'event-box' }],
    }],
    total: 1,
    items: [],
  });

  await services.downloadEventsService.downloadAllForAddress(hotWalletAddress, 0, UrlAction.StatisticsTransactions);

  const events = await services.eventsDataService.getData();
  assert.equal(events.length, 1);
  assert.equal(events[0].id, 'event-transaction');
  assert.equal((await storage.getDataById(rs_EventStoreName, 'event-transaction')).sourceTxId, 'source');
  assert.equal((await storage.getDataById(rs_DownloadStatusStoreName, `${hotWalletAddress}_event`)).status, 'true');
  assert.deepEqual(notifications.map(({ type }) => type), [EventType.StartFullDownload, EventType.EndFullDownload]);
});
