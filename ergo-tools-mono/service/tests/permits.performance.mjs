import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { PermitsDataService } from '../src/lib/permits.data.service.ts';
import { makeDataset, storageFor } from './fixtures/permits-dataset.mjs';
import { originalGetAdressPermits } from './fixtures/permits-reference.mjs';

const dataset = makeDataset(600, 12);
const args = [false, null, null, null, null, null];
const service = new PermitsDataService(storageFor(dataset), 'permits');
const expected = await originalGetAdressPermits(storageFor(dataset), ...args);
const durationsMs = [];
const loopDelayMaxMs = [];
let result;
for (let i = 0; i < 7; i++) {
  const delay = monitorEventLoopDelay({ resolution: 10 });
  delay.enable();
  await sleep(20);
  const start = performance.now();
  result = await service.getAdressPermits(...args);
  const duration = performance.now() - start;
  await sleep(20);
  delay.disable();
  assert.deepEqual(result, expected);
  if (i >= 2) {
    durationsMs.push(duration);
    loopDelayMaxMs.push(delay.max / 1e6);
  }
}
const report = {
  node: process.version, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  dataset: 'synthetic: 600 transaction groups, 12 watchers per group',
  inputPermits: dataset.permits.length, returnedPermits: result.length,
  warmups: 2, iterations: 5, durationsMs, loopDelayMaxMs, results: result,
};
if (process.env.PERMIT_BENCHMARK_OUTPUT) {
  await writeFile(process.env.PERMIT_BENCHMARK_OUTPUT, JSON.stringify(report, null, 2));
}
console.log(JSON.stringify({ ...report, results: undefined }, null, 2));
