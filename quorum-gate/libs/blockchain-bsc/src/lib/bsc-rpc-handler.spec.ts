import {
  BlockchainHandlerRegistry,
  JsonRpcError,
} from '@quorum-gate/blockchain';
import { BscRpcHandler, supportedBscMethods } from './bsc-rpc-handler';

describe('BSC JSON-RPC handler', () => {
  const handler = new BscRpcHandler();

  it('accepts approved read-only methods and preserves request parameters', () => {
    const request = handler.validateRequest(
      '{"jsonrpc":"2.0","method":"eth_getBalance","params":["0xabc","latest"],"id":"q"}',
    );
    expect(request).toEqual({
      jsonrpc: '2.0',
      method: 'eth_getBalance',
      params: ['0xabc', 'latest'],
      id: 'q',
    });
    expect(handler.identifyMethod(request)).toBe('eth_getBalance');
    expect(supportedBscMethods()).toContain('eth_getBalance');
  });

  it('rejects notifications, batches, malformed requests, and state-changing methods', () => {
    for (const body of [
      '{"jsonrpc":"2.0","method":"eth_chainId"}',
      '[{"jsonrpc":"2.0","method":"eth_chainId","id":1}]',
      '{"jsonrpc":"1.0","method":"eth_chainId","id":1}',
      '{"jsonrpc":"2.0","method":"eth_sendRawTransaction","params":["0x00"],"id":1}',
      '{"jsonrpc":"2.0","method":"eth_chainId","params":{},"id":1}',
    ]) {
      expect(() => handler.validateRequest(body)).toThrow(JsonRpcError);
    }
  });

  it('rejects upstream ID mismatches and invalid response structures', () => {
    const request = handler.validateRequest(
      '{"jsonrpc":"2.0","method":"eth_chainId","id":3}',
    );
    for (const body of [
      '{"jsonrpc":"2.0","id":4,"result":"0x38"}',
      '{"jsonrpc":"1.0","id":3,"result":"0x38"}',
      '{"jsonrpc":"2.0","id":3,"result":"0x38","error":{"code":-1,"message":"bad"}}',
      '{"jsonrpc":"2.0","id":3,"error":{"code":"bad","message":"bad"}}',
      '{"jsonrpc":"2.0","id":3,"result":9007199254740992}',
    ]) {
      expect(() => handler.validateResponse(body, request)).toThrow();
    }
  });

  it('returns a valid primary response without normalizing its content', () => {
    const request = handler.validateRequest(
      '{"jsonrpc":"2.0","method":"eth_getTransactionReceipt","params":["0xabc"],"id":8}',
    );
    const body =
      '{ "jsonrpc": "2.0", "id": 8, "result": { "status": "0x1", "extra": true } }';
    const response = handler.validateResponse(body, request);
    expect(response.result).toEqual({ status: '0x1', extra: true });
    expect(handler.normalizationRules(request)).toEqual([]);
  });

  it('registers handlers by chain identifier and generates protocol-compatible errors', () => {
    const registry = new BlockchainHandlerRegistry();
    registry.register(handler);
    expect(registry.get('bsc')).toBe(handler);
    expect(registry.list().map(({ chainId }) => chainId)).toEqual(['bsc']);
    expect(registry.get('ethereum')).toBeUndefined();
    expect(handler.createErrorResponse(2, -32001, 'Quorum failed')).toEqual({
      jsonrpc: '2.0',
      id: 2,
      error: { code: -32001, message: 'Quorum failed' },
    });
    expect(() => registry.register(handler)).toThrow('already registered');
  });
});
