import assert from 'node:assert/strict';
import test from 'node:test';
import { PermitsDataService } from '../src/lib/permits.data.service.ts';
import { ReportsDataService } from '../src/lib/reports.data.service.ts';
import { permitBulkAddresses, permitTriggerAddresses } from '../src/lib/chain.service.ts';
import { makeDataset, storageFor } from './fixtures/permits-dataset.mjs';
import { originalGetAdressPermits } from './fixtures/permits-reference.mjs';

const cases = [
  [false, false, null, null, null, null, null],
  [false, false, null, null, null, null, ['watcher-0']],
  [false, false, 2, 2023, 10, 2024, null],
  [false, false, 12, 2023, 1, 2023, null],
  [false, false, 0, 2023, 13, 2023, null],
  [false, false, 13, 2023, 0, 2024, null],
  [false, false, 2.5, 2023, 10.5, 2024, null],
  [false, false, 1, null, 2, 2024, null],
  [true, false, null, null, null, null, null],
  [true, false, null, null, null, null, []],
  [true, false, null, null, null, null, ['watcher-0', 'watcher-2']],
  [true, false, 1, 2020, 1, 2021, ['watcher-0']],
];

test('permit selection matches the original algorithm across modes and dates', async () => {
  const dataset = makeDataset(75, 4);
  for (const args of cases) {
    const expected = await originalGetAdressPermits(storageFor(dataset), ...args);
    const actual = await new PermitsDataService(storageFor(dataset), 'permits').getAdressPermits(...args);
    assert.deepEqual(actual, expected, JSON.stringify(args));
  }
});

test('active selection checks boxes from duplicate entries before deduplication', async () => {
  const [chain, bulkAddress] = Object.entries(permitBulkAddresses).find(([, address]) => address);
  const row = (id, transactionId, address, boxId, day) => ({
    id, transactionId, address, boxId, date: new Date(2024, 0, day),
    assets: [], wid: '', chainType: chain,
  });
  const dataset = {
    permits: [
      row('first', 'a', 'watcher', 'first-box', 4),
      row('duplicate', 'a', 'watcher', 'shared-box', 3),
      row('candidate', 'b', 'watcher', 'candidate-box', 2),
      row('trigger', 'b', `trigger_address_${chain}`, 'trigger-box', 2),
      row('linked', 'c', `trigger_address_${chain}`, 'trigger-box', 1),
      row('bulk', 'c', `bulk_address_${chain}`, 'shared-box', 1),
    ],
    boxes: [{ address: bulkAddress, openBoxesJson: JSON.stringify({ items: [{ boxId: 'shared-box' }] }) }],
  };
  const args = [true, false, null, null, null, null, ['watcher']];
  const expected = await originalGetAdressPermits(storageFor(dataset), ...args);
  assert.deepEqual(expected.map(p => p.id), ['first']);
  assert.deepEqual(await new PermitsDataService(storageFor(dataset), 'permits').getAdressPermits(...args), expected);
});

test('inactive queries skip open boxes and active queries parse saved inputs', async () => {
  const dataset = makeDataset(5, 2);
  const storage = storageFor(dataset);
  const getData = storage.getData;
  let boxReads = 0;
  storage.getData = async store => {
    if (store === 'openBoxesStore') boxReads++;
    return getData(store);
  };
  const service = new PermitsDataService(storage, 'permits');
  await service.getAdressPermits(false, null, null, null, null);
  assert.equal(boxReads, 0);
  const map = await service.getOpenBoxesMap();
  for (const [chain, address] of Object.entries(permitBulkAddresses)) {
    if (!address) continue;
    const matches = dataset.boxes.filter(box => box.address === address);
    assert.deepEqual(
      map[`bulk_address_${chain}`]?.map(input => input.boxId) ?? null,
      matches.length
        ? matches.flatMap(box => JSON.parse(box.openBoxesJson).items.map(input => input.boxId))
        : null,
    );
  }
  assert.equal(boxReads, 1);
});

test('mixed transaction graphs match the original algorithm', async () => {
  const [chain, bulkAddress] = Object.entries(permitBulkAddresses).find(([, address]) => address);
  const triggerAddress = Object.values(permitTriggerAddresses).find(Boolean);
  const addresses = ['watcher-0', 'watcher-1', triggerAddress, `trigger_address_${chain}`,
    bulkAddress, `bulk_address_${chain}`];
  for (let seed = 1; seed <= 20; seed++) {
    let state = seed;
    const random = max => {
      state = (state * 16807) % 2147483647;
      return state % max;
    };
    const permits = Array.from({ length: 80 }, (_, i) => ({
      id: `${seed}-${i}`, transactionId: `tx-${random(12)}`, address: addresses[random(addresses.length)],
      boxId: `box-${random(18)}`, date: new Date(2022 + random(4), random(12), 1 + random(27)),
      assets: [], wid: '', chainType: chain,
    }));
    const dataset = {
      permits,
      boxes: [{
        address: bulkAddress,
        openBoxesJson: JSON.stringify({
          items: ['box-0', 'box-2', 'box-4', 'box-6'].map(boxId => ({ boxId })),
        }),
      }],
    };
    for (const args of cases) {
      const expected = await originalGetAdressPermits(storageFor(dataset), ...args);
      const actual = await new PermitsDataService(storageFor(dataset), 'permits').getAdressPermits(...args);
      assert.deepEqual(actual, expected, `seed ${seed}, ${JSON.stringify(args)}`);
    }
  }
});

test('report statistics retain original permit selection and ordering', async () => {
  const dataset = makeDataset(50, 5);
  const permits = await originalGetAdressPermits(storageFor(dataset), false, null, null, null, null);
  const counts = {};
  const formatter = new Intl.DateTimeFormat('en-US', { month: 'long' });
  for (const permit of permits) {
    if (!permit.chainType || !permit.address || Number.isNaN(permit.date.getTime())) continue;
    const months = counts[permit.chainType] ??= {};
    const addresses = months[formatter.format(permit.date)] ??= {};
    addresses[permit.address] = (addresses[permit.address] ?? 0) + 1;
  }
  const watcherPerformances = {};
  for (const [chain, months] of Object.entries(counts)) {
    watcherPerformances[chain] = {};
    for (const [month, addresses] of Object.entries(months)) {
      watcherPerformances[chain][month] = Object.entries(addresses)
        .map(([address, reports]) => ({ address: { address, chainType: chain }, reports }))
        .sort((a, b) => b.reports - a.reports);
    }
  }
  const reports = new ReportsDataService(storageFor(dataset), null, 3, 'permits');
  assert.deepEqual(await reports.getWatcherPerformanceByChainTypeFromReports(), { watcherPerformances });
});
