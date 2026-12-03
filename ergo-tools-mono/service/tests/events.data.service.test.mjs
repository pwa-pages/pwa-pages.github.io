import assert from 'node:assert/strict';
import test from 'node:test';
import { SByte, SColl } from '@fleet-sdk/serializer';
import { of } from 'rxjs';
import { hotWalletAddress, permitBulkAddresses } from '../src/lib/chain.service.ts';
import { rs_EventStoreName } from '../src/lib/constants.ts';
import { EventsDataService } from '../src/lib/events.data.service.ts';
import { Register } from '../src/lib/models.ts';

const permitAddress = Object.values(permitBulkAddresses).find(Boolean);
const encoder = new TextEncoder();
const fields = [
  'source-tx', 'firo', 'binance', 'source-address', 'destination-address',
  '00000004a817c800', '0000000000000002', '0000000000000003',
  'source-token', 'destination-token', 'source-block', '0000000000000004',
];

function input(data, address = permitAddress) {
  return {
    address,
    additionalRegisters: data === undefined ? {} : {
      R5: data instanceof Register ? data : { value: { data } },
    },
  };
}

function output(address = hotWalletAddress, boxId = 'box') {
  return { address, boxId };
}

function transaction(data, boxId = 'box', timestamp) {
  return { id: 'transaction', timestamp, inputs: [input(data)], outputs: [output(hotWalletAddress, boxId)] };
}

function setup(convert = () => of(1)) {
  const writes = [];
  const service = new EventsDataService({
    addData: async (store, data) => writes.push({ store, data }),
  }, { convert });
  return { service, writes };
}

test('rounds converted USD and EUR amounts to two decimal places', async () => {
  const { service, writes } = setup(() => of(1.239));
  await service.addData('', [transaction(fields)]);

  assert.equal(writes[0].data[0].amountUSD, 1.24);
  assert.equal(writes[0].data[0].amountEUR, 1.24);
});

test('rounds the event amount to the token precision', async () => {
  const data = [...fields];
  data[1] = 'handshake';
  data[5] = '000000000012d687';
  data[8] = 'hns';
  const { service, writes } = setup();
  await service.addData('', [transaction(data)]);

  assert.equal(writes[0].data[0].amount, 1.234567);
});

test('parses a complete event from a Fleet-serialized R5 register', async () => {
  const { service, writes } = setup();
  const bytes = fields.map((field, index) =>
    [5, 6, 7, 11].includes(index)
      ? Uint8Array.from(field.match(/../g), (byte) => parseInt(byte, 16))
      : encoder.encode(field),
  );
  const register = new Register(SColl(SColl(SByte), bytes).toHex());
  assert.ok(register.value.data.every((field) => field instanceof Uint8Array));
  await service.addData('unrelated-download-address', [transaction(register)]);

  assert.equal(writes.length, 1);
  assert.equal(writes[0].store, rs_EventStoreName);
  const event = writes[0].data[0];
  assert.deepEqual({
    id: event.id,
    sourceChain: event.sourceChain,
    destinationChain: event.destinationChain,
    sourceAddress: event.sourceAddress,
    destinationAddress: event.destinationAddress,
    amount: event.amount,
    bridgeFee: event.bridgeFee,
    networkFee: event.networkFee,
    sourceTokenId: event.sourceTokenId,
    destinationTokenId: event.destinationTokenId,
    amountUSD: event.amountUSD,
    amountEUR: event.amountEUR,
  }, {
    id: 'transaction',
    sourceChain: 'Firo',
    destinationChain: 'Binance',
    sourceAddress: 'source-address',
    destinationAddress: 'destination-address',
    amount: 20000000000,
    bridgeFee: 2,
    networkFee: 3,
    sourceTokenId: 'source-token',
    destinationTokenId: 'destination-token',
    amountUSD: 1,
    amountEUR: 1,
  });
});

test('does not store events before the data start date', async () => {
  const { service, writes } = setup();
  await service.addData('', [transaction(fields, 'box', '2026-11-25T23:59:59.999Z')]);

  assert.deepEqual(writes, []);
});

test('stores events on the data start date', async () => {
  const { service, writes } = setup();
  await service.addData('', [transaction(fields, 'box', '2026-11-26T00:00:00.000Z')]);

  assert.equal(writes.length, 1);
  assert.equal(writes[0].data.length, 1);
});

test('decodes supported numeric forms and UTF-8 byte arrays', async () => {
  const variants = [
    ['00000004a817c800', 20000000000],
    ['0x00000004a817c800', 20000000000],
    [[0, 0, 0, 4, 168, 23, 200, 0], 20000000000],
    [new Uint8Array([0, 0, 0, 4, 168, 23, 200, 0]), 20000000000],
    ['00', 0], [[0], 0], [0n, 0], [0, 0],
    [BigInt(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER],
    [Number.MIN_SAFE_INTEGER, Number.MIN_SAFE_INTEGER],
  ];
  for (const [value, expected] of variants) {
    const data = [...fields];
    data[1] = Array.from(encoder.encode('firo'));
    data[2] = encoder.encode('binance');
    data[3] = encoder.encode('café');
    data[5] = value;
    const { service, writes } = setup();
    await service.addData('', [transaction(data)]);
    const event = writes[0].data[0];
    assert.equal(event.amount, expected);
    assert.equal(event.sourceChain, 'Firo');
    assert.equal(event.destinationChain, 'Binance');
    assert.equal(event.sourceAddress, 'café');
  }
});

test('maps token-map chain names to string-valued ChainType values', async () => {
  const data = [...fields];
  data[1] = 'bitcoin-runes';
  data[2] = 'ethereum';
  const { service, writes } = setup();
  await service.addData('', [transaction(data)]);

  assert.equal(writes[0].data[0].sourceChain, 'Runes');
  assert.equal(writes[0].data[0].destinationChain, 'Ethereum');
});

test('rejects event chains that cannot be mapped to ChainType', async () => {
  const data = [...fields];
  data[1] = 'unknown-chain';
  const { service, writes } = setup();
  await assert.rejects(
    service.addData('', [transaction(data)]),
    /Unknown Rosen chain "unknown-chain"/,
  );
  assert.equal(writes.length, 0);
});

test('filters outputs and uses the first permit input only', async () => {
  const { service, writes } = setup();
  await service.addData('', [
    { id: 'ignored', inputs: [input(fields)], outputs: [output('other')] },
    { id: 'no-permit', inputs: [input(fields, 'other')], outputs: [output()] },
    { id: 'no-register', inputs: [input(undefined), input(fields)], outputs: [output()] },
    { id: 'accepted', inputs: [input(fields)], outputs: [output('other'), output(), output()] },
  ]);
  assert.deepEqual(writes[0].data.map(({ id }) => id), ['accepted']);
});

test('rejects invalid R5 register data with context', async () => {
  const { service, writes } = setup();
  await assert.rejects(
    service.addData('', [transaction(['invalid'], 'bad-box')]),
    /Invalid R5 event register in transaction transaction, output bad-box, field 1 \(type: Array\)/,
  );
  assert.equal(writes.length, 0);
});

test('rejects malformed or unsafe numeric fields with runtime type and context', async () => {
  const invalid = [
    ['', 'string'], ['0x', 'string'], ['abc', 'string'], ['00xz', 'string'], ['0x 00', 'string'],
    [[-1], 'Array'], [[256], 'Array'], [[1.5], 'Array'], [[1, '2'], 'Array'], [[], 'Array'],
    [new Array(1), 'Array'],
    ['0020000000000000', 'string'],
    [new Uint8Array([0x20, 0, 0, 0, 0, 0, 0]), 'Uint8Array'],
    [BigInt(Number.MAX_SAFE_INTEGER) + 1n, 'bigint'],
    [Number.MAX_SAFE_INTEGER + 1, 'number'], [NaN, 'number'], [null, 'null'],
  ];
  for (const [value, type] of invalid) {
    const data = [...fields];
    data[5] = value;
    const { service, writes } = setup();
    await assert.rejects(
      service.addData('', [transaction(data, 'bad-box')]),
      (error) => error.message.includes(`numeric field 5 in transaction transaction, output bad-box (type: ${type};`),
    );
    assert.equal(writes.length, 0);
  }
});

test('rejects invalid text byte arrays with runtime type and context', async () => {
  const data = [...fields];
  data[1] = [102, 256];
  const { service, writes } = setup();
  await assert.rejects(
    service.addData('', [transaction(data, 'bad-box')]),
    /Invalid R5 text field 1 in transaction transaction, output bad-box \(type: Array\)/,
  );
  assert.equal(writes.length, 0);
});
