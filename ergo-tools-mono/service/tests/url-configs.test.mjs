import assert from 'node:assert/strict';
import test from 'node:test';
import { globalUrlConfigs, UrlAction, UrlConfigSet } from '../src/lib/constants.ts';
import { TransactionDownloadService } from '../src/lib/transaction.download.service.ts';

test('each action exposes its primary and retry endpoints', () => {
  for (const action of Object.values(UrlAction)) {
    const config = globalUrlConfigs[action];
    assert.ok(config instanceof UrlConfigSet);
    assert.equal(config.getUrl().url, 'https://node-p2p.ergoplatform.com');
    assert.equal(config.getRetryUrl().url, 'https://api.ergoplatform.com');
    assert.equal(config.primary.isNode, true);
    assert.equal(config.retry.isNode, false);
  }
});

test('single-endpoint configurations retry the primary URL', () => {
  const primary = { isNode: true, url: 'http://localhost:9054' };
  const config = new UrlConfigSet(primary);
  assert.equal(config.getUrl(), primary);
  assert.equal(config.getRetryUrl(), primary);
  assert.equal(config.retry, primary);
});

test('transaction downloads continue to select the primary endpoint', () => {
  const primary = { isNode: false, url: 'https://primary.example' };
  const retry = { isNode: true, url: 'https://retry.example' };
  const config = new UrlConfigSet(primary, retry);
  const service = new TransactionDownloadService(1, 1, null, null, null, {
    [UrlAction.StatisticsTransactions]: config,
  });
  assert.equal(service.getUrlConfigs(UrlAction.StatisticsTransactions), config);
});
