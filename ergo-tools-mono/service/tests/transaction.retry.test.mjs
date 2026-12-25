import assert from 'node:assert/strict';
import test from 'node:test';
import { UrlConfigSet } from '../src/lib/constants.ts';
import { TransactionDownloadService } from '../src/lib/transaction.download.service.ts';

const node = { isNode: true, url: 'https://node.example' };
const explorer = { isNode: false, url: 'https://explorer.example' };
const response = { items: [{ timestamp: 1705000000000, inputs: [], outputs: [] }], total: 1 };
const success = () => ({ ok: true, async json() { return response; } });
const service = () => new TransactionDownloadService(1, 1, null, null, null, {});

function silenceLogs(t) {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
}

test('a successful primary request is not retried', async (t) => {
  silenceLogs(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => success());
  const result = await service().downloadTransactions('address', 3, 5, new UrlConfigSet(node, explorer));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[0], 'https://node.example/blockchain/transaction/byAddress?offset=3&limit=5');
  assert.deepEqual(result, { transactions: response.items, total: 1, items: [] });
});

test('a failed node request retries using the explorer API and preserves pagination', async (t) => {
  silenceLogs(t);
  let attempts = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    ++attempts === 1 ? { ok: false, status: 503 } : success());
  const result = await service().downloadTransactions('address', 3, 5, new UrlConfigSet(node, explorer));
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(fetch.mock.calls[0].arguments[1], {
    method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'address',
  });
  assert.equal(fetch.mock.calls[1].arguments[0], 'https://explorer.example/api/v1/addresses/address/transactions?offset=3&limit=5');
  assert.equal(fetch.mock.calls[1].arguments[1], undefined);
  assert.deepEqual(result, { transactions: response.items, total: 1, items: [] });
});

test('an explorer network error retries using the node API', async (t) => {
  silenceLogs(t);
  let attempts = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    if (++attempts === 1) throw new Error('network error');
    return success();
  });
  await service().downloadTransactions('address', 0, 10, new UrlConfigSet(explorer, node));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(fetch.mock.calls[0].arguments[0], 'https://explorer.example/api/v1/addresses/address/transactions?offset=0&limit=10');
  assert.equal(fetch.mock.calls[1].arguments[0], 'https://node.example/blockchain/transaction/byAddress?offset=0&limit=10');
  assert.equal(fetch.mock.calls[1].arguments[1].method, 'POST');
});

test('a malformed response retries the same endpoint when no retry is configured', async (t) => {
  silenceLogs(t);
  let attempts = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    ++attempts === 1 ? { ok: true, async json() { return {}; } } : success());
  await service().downloadTransactions('address', 0, 10, new UrlConfigSet(node));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(fetch.mock.calls[0].arguments[0], fetch.mock.calls[1].arguments[0]);
});

test('the retry error is propagated after both attempts fail', async (t) => {
  silenceLogs(t);
  const retryError = new Error('retry failed');
  let attempts = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    if (++attempts === 1) throw new Error('primary failed');
    throw retryError;
  });
  await assert.rejects(service().downloadTransactions('address', 0, 10, new UrlConfigSet(node, explorer)), retryError);
  assert.equal(fetch.mock.callCount(), 2);
});

test('explorer hosts without a scheme continue to use HTTPS', async (t) => {
  silenceLogs(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => success());
  await service().downloadTransactions('address', 0, 10, new UrlConfigSet({ isNode: false, url: 'explorer.example' }));
  assert.equal(fetch.mock.calls[0].arguments[0], 'https://explorer.example/api/v1/addresses/address/transactions?offset=0&limit=10');
});
