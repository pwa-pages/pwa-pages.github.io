import { parseStrictJson, type JsonNormalizationRule } from '@quorum-gate/core';
import {
  JsonRpcError,
  type BlockchainRpcHandler,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from '@quorum-gate/blockchain';

const APPROVED_READ_METHODS = new Set([
  'eth_blockNumber',
  'eth_call',
  'eth_chainId',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_getBalance',
  'eth_getBlockByHash',
  'eth_getBlockByNumber',
  'eth_getBlockTransactionCountByHash',
  'eth_getBlockTransactionCountByNumber',
  'eth_getCode',
  'eth_getLogs',
  'eth_getProof',
  'eth_getStorageAt',
  'eth_getTransactionByBlockHashAndIndex',
  'eth_getTransactionByBlockNumberAndIndex',
  'eth_getTransactionByHash',
  'eth_getTransactionCount',
  'eth_getTransactionReceipt',
  'eth_getUncleByBlockHashAndIndex',
  'eth_getUncleByBlockNumberAndIndex',
  'eth_getUncleCountByBlockHash',
  'eth_getUncleCountByBlockNumber',
  'net_listening',
  'net_version',
  'web3_clientVersion',
]);

export class BscRpcHandler implements BlockchainRpcHandler {
  readonly chainId = 'bsc';
  readonly name = 'BNB Smart Chain';

  supportedMethods(): string[] {
    return supportedBscMethods();
  }

  identifyMethod(request: JsonRpcRequest): string {
    return request.method;
  }

  validateRequest(text: string): JsonRpcRequest {
    let value: unknown;
    try {
      value = parseStrictJson(text);
    } catch (error) {
      throw new JsonRpcError(
        -32700,
        error instanceof Error ? error.message : 'Invalid JSON',
      );
    }

    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new JsonRpcError(-32600, 'Invalid Request');
    }
    const request = value as Record<string, unknown>;
    if (
      request['jsonrpc'] !== '2.0' ||
      typeof request['method'] !== 'string' ||
      !Object.prototype.hasOwnProperty.call(request, 'id') ||
      !isValidId(request['id']) ||
      (request['params'] !== undefined && !Array.isArray(request['params']))
    ) {
      throw new JsonRpcError(
        -32600,
        'Invalid Request; notifications and batch requests are unsupported',
      );
    }
    if (!APPROVED_READ_METHODS.has(request['method'] as string)) {
      throw new JsonRpcError(
        -32601,
        'Method not supported',
        undefined,
        request['id'] as string | number | null,
      );
    }
    return request as unknown as JsonRpcRequest;
  }

  validateResponse(text: string, request: JsonRpcRequest): JsonRpcResponse {
    let value: unknown;
    try {
      value = parseStrictJson(text);
    } catch {
      throw new Error('Upstream returned invalid JSON');
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Upstream returned an invalid JSON-RPC response');
    }
    const response = value as Record<string, unknown>;
    const hasResult = Object.prototype.hasOwnProperty.call(response, 'result');
    const hasError = Object.prototype.hasOwnProperty.call(response, 'error');
    if (
      response['jsonrpc'] !== '2.0' ||
      !isValidId(response['id']) ||
      !idsEqual(response['id'], request.id) ||
      hasResult === hasError
    ) {
      throw new Error('Upstream returned an invalid JSON-RPC response');
    }
    if (hasError) {
      const rpcError = response['error'];
      if (
        rpcError === null ||
        typeof rpcError !== 'object' ||
        Array.isArray(rpcError) ||
        typeof (rpcError as Record<string, unknown>)['code'] !== 'number' ||
        !Number.isSafeInteger((rpcError as Record<string, unknown>)['code']) ||
        typeof (rpcError as Record<string, unknown>)['message'] !== 'string'
      ) {
        throw new Error('Upstream returned an invalid JSON-RPC error');
      }
    }
    return response as unknown as JsonRpcResponse;
  }

  normalizationRules(_request: JsonRpcRequest): JsonNormalizationRule[] {
    return [];
  }

  createErrorResponse(
    id: string | number | null,
    code: number,
    message: string,
    data?: unknown,
  ): JsonRpcResponse {
    return {
      jsonrpc: '2.0',
      id,
      error: { code, message, ...(data === undefined ? {} : { data }) },
    };
  }
}

function isValidId(value: unknown): value is string | number | null {
  return (
    value === null ||
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isSafeInteger(value))
  );
}

function idsEqual(left: unknown, right: unknown): boolean {
  return typeof left === typeof right && left === right;
}

export function supportedBscMethods(): string[] {
  return [...APPROVED_READ_METHODS].sort();
}
