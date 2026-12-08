import assert from 'node:assert/strict';
import test from 'node:test';
import { lastValueFrom } from 'rxjs';
import { DownloadService } from '../src/lib/download.service.ts';
import { EventService } from '../src/lib/event.service.ts';
import { EventType } from '../src/lib/models.ts';
import { PriceService } from '../src/lib/price.service.ts';
import { TransactionDownloadService } from '../src/lib/transaction.download.service.ts';
import { WatchersDataService } from '../src/lib/watchers.data.service.ts';

const reset = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
const unavailable = () => Promise.resolve({ ok: false, status: 503 });
const disconnected = () => Promise.reject(reset);

function storage(initial = new Map()) {
  return {
    entries: initial,
    async getDataById(_store, key) { return initial.get(key) ?? null; },
    async addData(_store, data, key) { initial.set(key, data[0]); },
  };
}

for (const [name, fetchFailure, expected] of [
  ['HTTP 503', unavailable, /Server returned code: 503/],
  ['ECONNRESET', disconnected, reset],
]) {
  test(`${name} propagates from every download API without overwriting cache`, async (t) => {
    t.mock.method(console, 'error', () => {});
    t.mock.method(console, 'log', () => {});
    t.mock.method(globalThis, 'fetch', fetchFailure);
    const cache = storage();
    const download = new DownloadService(cache);

    await assert.rejects(download.download('https://example.test/no-cache'), expected);
    await assert.rejects(download.downloadPermitInfo('https://example.test'), expected);
    await assert.rejects(lastValueFrom(download.downloadStream('https://example.test/get')), expected);
    await assert.rejects(lastValueFrom(download.downloadPostStream('https://example.test/post', 'body')), expected);
    await assert.rejects(lastValueFrom(download.downloadBalance('address')), expected);
    download.useNode = true;
    await assert.rejects(lastValueFrom(download.downloadBalance('address')), expected);
    assert.equal(cache.entries.size, 0);

    const cached = { tokens: [{ name: 'cached', amount: 10 }] };
    cache.entries.set('https://example.test/get', cached);
    const values = [];
    await assert.rejects(new Promise((resolve, reject) => {
      download.downloadStream('https://example.test/get').subscribe({
        next: (value) => values.push(value),
        error: reject,
        complete: resolve,
      });
    }), expected);
    assert.deepEqual(values, [cached]);
    assert.equal(cache.entries.get('https://example.test/get'), cached);
  });
}

test('permit conversion does not mutate a cached balance when refresh fails', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  t.mock.method(globalThis, 'fetch', unavailable);
  const cached = { tokens: [{
    tokenId: '8b08cdd5449a9592a9e79711d7d79249d7a03c535d17efaee83e216e80a44c4b',
    amount: 6000, decimals: 0,
  }] };
  const cache = { async getDataById() { return cached; }, async addData() { assert.fail('must not write'); } };
  const downloads = new DownloadService(cache);
  const service = new WatchersDataService(downloads, new PriceService(downloads), { async sendEvent() {} });
  const values = [];
  await assert.rejects(new Promise((resolve, reject) => {
    service.getPermitsInfo('Ergo').subscribe({ next: (value) => values.push(value), error: reject, complete: resolve });
  }), /503/);
  assert.equal(values[0].amount, 2);
  assert.equal(cached.tokens[0].amount, 6000);
});

test('failed background refreshes preserve data, finish, and can recover', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  let online = false;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (!online) {
      if (url.includes('coingecko')) throw reset;
      return { ok: false, status: 503 };
    }
    return {
      ok: true,
      async json() {
        return url.includes('coingecko')
          ? { ergo: { eur: 1, usd: 2 }, 'rosen-bridge': { eur: 3, usd: 4 } }
          : { tokens: [{ name: 'rspv3ErgoAWC', amount: 7 }] };
      },
    };
  });
  const cache = storage();
  const downloads = new DownloadService(cache);
  let finish;
  const sent = [];
  const sender = { async sendEvent(event) {
    sent.push(event.type);
    if (event.type === EventType.EndFullDownload) finish();
  } };
  const service = new WatchersDataService(downloads, new PriceService(downloads), sender);
  const refresh = async () => {
    const finished = new Promise((resolve) => { finish = resolve; });
    await service.download();
    await finished;
    await new Promise((resolve) => setImmediate(resolve));
  };

  await refresh();
  assert.equal(sent.includes(EventType.WatchersStatsChanged), false);
  assert.equal(cache.entries.size, 0);
  online = true;
  await refresh();
  assert.equal(service.watchersStats.chainWatcherCount.Ergo, 7);
  assert.ok(cache.entries.size > 0);
  const saved = new Map(cache.entries);
  online = false;
  await refresh();
  assert.equal(service.watchersStats.chainWatcherCount.Ergo, 7);
  assert.deepEqual(cache.entries, saved);
});

test('a failed price refresh retains existing currency amounts', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  PriceService.currencyRates = undefined;
  PriceService.lastRefreshTime = undefined;
  let priceRequests = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.includes('coingecko')) {
      priceRequests++;
      throw reset;
    }
    return { ok: true, async json() { return { tokens: [] }; } };
  });
  let finish;
  const sender = { async sendEvent(event) {
    if (event.type === EventType.EndFullDownload) finish();
  } };
  const downloads = new DownloadService(storage());
  const service = new WatchersDataService(downloads, new PriceService(downloads), sender);
  const amounts = service.watchersStats.watchersAmountsPerCurrency.USD;
  amounts.permitValue = 9;
  amounts.rsnCollateral = 5;
  amounts.ergCollateral = 7;
  const finished = new Promise((resolve) => { finish = resolve; });
  await service.download();
  await finished;
  assert.ok(priceRequests > 0);
  assert.equal(amounts.permitValue, 9);
  assert.equal(amounts.rsnCollateral, 5);
  assert.equal(amounts.ergCollateral, 7);
});

test('a rejected event callback does not terminate the event stream', async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  const events = new EventService();
  const received = [];
  await events.subscribeToEvent(EventType.EventsRequested, async (value) => {
    received.push(value);
    if (received.length === 1) throw reset;
  });
  await events.sendEventWithData(EventType.EventsRequested, 'first');
  await new Promise((resolve) => setImmediate(resolve));
  await events.sendEventWithData(EventType.EventsRequested, 'second');
  assert.deepEqual(received, ['first', 'second']);
  assert.equal(errors.mock.callCount(), 1);
});

test('a failed price download does not purge transaction cache', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  t.mock.method(globalThis, 'fetch', disconnected);
  PriceService.currencyRates = undefined;
  PriceService.lastRefreshTime = undefined;
  const prices = new PriceService(new DownloadService(storage()));
  const cached = [{ id: 'existing' }];
  const data = {
    async addData() { await lastValueFrom(prices.convert(1, 'ERG', 'USD')); },
    async purgeData() { cached.length = 0; },
  };
  const download = new TransactionDownloadService(1, 1, data, null, null, {});
  download.downloadTransactions = async () => ({ transactions: [] });
  await assert.rejects(download.downloadForAddress('address', {}, undefined, { throwOnError: true }), reset);
  assert.deepEqual(cached, [{ id: 'existing' }]);
});
