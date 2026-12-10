import { parseTree } from 'jsonc-parser';
import {
  canonicalJson,
  findJsonTreeNodes,
  jsonStructurallyEqual,
  modifyJsonPath,
  normalizeJson,
  parseStrictJson,
  readJsonPath,
  traverseJsonTree,
  verifyQuorum,
} from './core';

describe('strict JSON utilities', () => {
  it('traverses nested values using stable object and array paths', () => {
    const root = parseTree('{"items":[{"hash":"0xabc"}]}');
    expect(root).toBeDefined();
    const paths: string[] = [];
    traverseJsonTree(root!, (_node, path) => paths.push(JSON.stringify(path)));
    expect(paths).toContain('["items",0,"hash"]');
    expect(findJsonTreeNodes(root!, ['items', 0, 'hash'])).toHaveLength(1);
  });

  it('reads and modifies arbitrary nested paths without losing siblings', () => {
    const text = modifyJsonPath(
      '{"result":{"logs":[{"amount":"0x1","status":1}]}}',
      ['result', 'logs', 0, 'amount'],
      '0x2',
    );
    const value = parseStrictJson(text);
    expect(readJsonPath(value, ['result', 'logs', 0, 'amount'])).toBe('0x2');
    expect(readJsonPath(value, ['result', 'logs', 0, 'status'])).toBe(1);
    expect(readJsonPath(value, ['missing'])).toBeUndefined();
  });

  it('ignores object key order and formatting but preserves array order and values', () => {
    expect(
      jsonStructurallyEqual(
        '{ "a": 1, "b": [true, null] }',
        '{"b":[true,null],"a":1}',
      ),
    ).toBe(true);
    expect(jsonStructurallyEqual('{"values":[1,2]}', '{"values":[2,1]}')).toBe(
      false,
    );
    expect(jsonStructurallyEqual('{"value":null}', '{}')).toBe(false);
    expect(jsonStructurallyEqual('{"value":"0xa"}', '{"value":"0xA"}')).toBe(
      false,
    );
  });

  it('detects changed transaction amounts, addresses, hashes, and statuses', () => {
    const receipt = {
      result: {
        transactionHash: '0xabc',
        to: '0x123',
        amount: '0x10',
        status: '0x1',
      },
    };
    for (const [path, changed] of [
      [['result', 'amount'], '0x11'],
      [['result', 'to'], '0x124'],
      [['result', 'transactionHash'], '0xabd'],
      [['result', 'status'], '0x0'],
    ] as Array<[string[], string]>) {
      const changedReceipt = structuredClone(receipt);
      let target = changedReceipt as Record<string, unknown>;
      for (const segment of path.slice(0, -1)) {
        target = target[segment] as Record<string, unknown>;
      }
      target[path[path.length - 1]] = changed;
      expect(
        jsonStructurallyEqual(
          JSON.stringify(receipt),
          JSON.stringify(changedReceipt),
        ),
      ).toBe(false);
    }
  });

  it('rejects duplicate keys, comments, trailing commas, and unsafe numbers', () => {
    for (const invalid of [
      '{"amount":1,"amount":2}',
      '{"amount":1,}',
      '{"amount":1 /* comment */}',
      '{"amount":9007199254740992}',
      '{"amount":1.5}',
    ]) {
      expect(() => parseStrictJson(invalid)).toThrow();
    }
  });

  it('normalizes deterministically, idempotently, and only by explicit rules', () => {
    const first = normalizeJson('{"b":2,"a":{"value":"0xAb"}}');
    const second = normalizeJson(JSON.stringify(first));
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(canonicalJson('{"b":2,"a":1}')).toBe(canonicalJson('{"a":1,"b":2}'));
    expect(
      canonicalJson('{"result":{"time":1}}', [
        { path: ['result', 'time'], replacement: 0 },
      ]),
    ).toBe('{"result":{"time":0}}');
    expect(() => parseStrictJson('')).toThrow();
  });
});

describe('quorum decision', () => {
  const equals = (left: string, right: string) => left === right;

  it('requires the primary response and the configured number of matching providers', () => {
    expect(
      verifyQuorum(
        [
          { endpointId: 'v1', role: 'validator', value: 'same' },
          { endpointId: 'v2', role: 'validator', value: 'same' },
        ],
        2,
        equals,
      ).accepted,
    ).toBe(false);
    expect(
      verifyQuorum(
        [
          { endpointId: 'p', role: 'primary', value: 'same' },
          { endpointId: 'v1', role: 'validator', value: 'same' },
          { endpointId: 'v2', role: 'validator', value: 'other' },
        ],
        2,
        equals,
      ),
    ).toMatchObject({ accepted: true, primary: 'same', agreeingProviders: 2 });
  });

  it('does not replace the primary result with a validator majority', () => {
    const decision = verifyQuorum(
      [
        { endpointId: 'p', role: 'primary', value: 'primary' },
        { endpointId: 'v1', role: 'validator', value: 'validator' },
        { endpointId: 'v2', role: 'validator', value: 'validator' },
      ],
      2,
      equals,
    );
    expect(decision.accepted).toBe(false);
    expect(decision.primary).toBe('primary');
  });

  it('counts the primary plus matching validators against the configured threshold', () => {
    const responses = [
      { endpointId: 'p', role: 'primary' as const, value: 'primary' },
      { endpointId: 'v1', role: 'validator' as const, value: 'primary' },
      { endpointId: 'v2', role: 'validator' as const, value: 'primary' },
      { endpointId: 'v3', role: 'validator' as const, value: 'other' },
      { endpointId: 'v4', role: 'validator' as const, value: 'other' },
    ];
    expect(verifyQuorum(responses, 3, equals)).toMatchObject({
      accepted: true,
      agreeingProviders: 3,
      primary: 'primary',
    });
    expect(verifyQuorum(responses, 4, equals).accepted).toBe(false);
  });

  it('rejects duplicate primaries and duplicate endpoint votes', () => {
    expect(
      verifyQuorum(
        [
          { endpointId: 'p1', role: 'primary', value: 'same' },
          { endpointId: 'p2', role: 'primary', value: 'same' },
        ],
        2,
        equals,
      ).accepted,
    ).toBe(false);
    expect(
      verifyQuorum(
        [
          { endpointId: 'p', role: 'primary', value: 'same' },
          { endpointId: 'v', role: 'validator', value: 'same' },
          { endpointId: 'v', role: 'validator', value: 'same' },
        ],
        2,
        equals,
      ).accepted,
    ).toBe(false);
  });
});
