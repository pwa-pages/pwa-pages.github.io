import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  parseTree,
  type Node as JsonNode,
  type ParseError,
} from 'jsonc-parser';
import {
  BSC_PLAYGROUND_METHOD_ALLOWLIST,
  bscPlaygroundTestCases,
  discoverRecentBscLogs,
} from '@quorum-gate/blockchain-bsc';
import {
  JsonRpcError,
  type JsonRpcRequest,
  type PlaygroundDiscoveryData,
  type BlockchainHandlerRegistry,
} from '@quorum-gate/blockchain';
import type { RpcListener, UpstreamEndpoint } from '@quorum-gate/shared-types';
import type { GatewayConfig } from './config';
import { parseBody, isRecord } from './errors';
import { postUpstream, UpstreamHttpError } from './upstream';
import { callProvider } from './rpc-verification';
import { UpstreamSemaphore } from './upstream-semaphore';
import type { ProviderOutcome } from './diagnostics';
import { evaluatePlaygroundConsensus } from './playground-consensus';

interface ProviderExecution {
  providerId: string;
  providerName: string;
  executionTimestamp: string;
  status:
    | 'success'
    | 'null-result'
    | 'json-rpc-error'
    | 'malformed'
    | 'http-error'
    | 'rate-limited'
    | 'transport-error'
    | 'timeout'
    | 'cancelled'
    | 'size-limit';
  httpStatus?: number;
  durationMs: number;
  responseSize: number;
  rawResponse: string;
  transportError?: string;
  jsonRpcError?: { code: number; message: string; data?: unknown };
  incomplete: boolean;
}

export interface PlaygroundRouteContext {
  app: FastifyInstance;
  config: GatewayConfig;
  listeners: Map<string, RpcListener>;
  blockchainHandlers: BlockchainHandlerRegistry;
  semaphore: UpstreamSemaphore;
}

export function registerPlaygroundRoutes(ctx: PlaygroundRouteContext): void {
  const { app, config, listeners, blockchainHandlers, semaphore } = ctx;
  const activeExecutions = new Map<
    string,
    { controller: AbortController; results: Array<Record<string, unknown>> }
  >();
  const playgroundSemaphore = new UpstreamSemaphore(
    config.playgroundMaxConcurrency,
    Math.min(Number.MAX_SAFE_INTEGER, config.playgroundMaxConcurrency * 4),
  );
  const discoveryGroup = Symbol('playground-discovery');
  const executeDiscoveryRpc = (
    endpoint: UpstreamEndpoint,
    rpcRequest: JsonRpcRequest,
    signal: AbortSignal,
  ) =>
    playgroundSemaphore.run(
      () =>
        semaphore.run(
          () => executeJsonRpc(endpoint, rpcRequest, config, signal),
          discoveryGroup,
          signal,
        ),
      discoveryGroup,
      signal,
    );

  app.get('/api/developer/playground/status', async () => ({
    developerMode: true,
    referenceHeightOffset: config.playgroundReferenceHeightOffset,
    maxResponseBytes: config.playgroundMaxResponseBytes,
    maxConcurrency: config.playgroundMaxConcurrency,
  }));

  app.get<{ Querystring: { listenerId?: string } }>(
    '/api/developer/playground/catalogue',
    async (request, reply) => {
      const listener = listeners.get(request.query.listenerId ?? '');
      if (!listener) {
        return reply.code(404).send({ error: 'Listener not found' });
      }
      if (listener.blockchain !== 'bsc') {
        return reply
          .code(400)
          .send({ error: 'No playground implementation for this blockchain' });
      }
        return {
        blockchain: listener.blockchain,
        allowlist: [...BSC_PLAYGROUND_METHOD_ALLOWLIST],
        testCases: bscPlaygroundTestCases({ referenceHeight: 0 }),
      };
    },
  );

  app.post('/api/developer/playground/discover', async (request, reply) => {
    const body = parseBody(request);
    if (!isRecord(body)) {
      return reply.code(400).send({ error: 'Invalid discovery request' });
    }
    const listener = listeners.get(
      typeof body['listenerId'] === 'string' ? body['listenerId'] : '',
    );
    if (!listener) {
      return reply.code(404).send({ error: 'Listener not found' });
    }
    const providerIds = Array.isArray(body['providerIds'])
      ? body['providerIds'].filter(
          (value): value is string => typeof value === 'string',
        )
      : [];
    const providers = listener.endpoints.filter(
      (endpoint) => endpoint.enabled && providerIds.includes(endpoint.id),
    );
    if (providers.length === 0) {
      return reply.code(400).send({ error: 'No enabled providers selected' });
    }

    let currentHeight: number | undefined;
    let discoveryProvider: UpstreamEndpoint | undefined;
    for (const provider of providers) {
      const outcome = await executeDiscoveryRpc(
        provider,
        requestRpc('eth_blockNumber', []),
        new AbortController().signal,
      );
      if (outcome.status === 'success' || outcome.status === 'null-result') {
        const parsed = parseRpcResult(outcome.rawResponse);
        if (
          typeof parsed?.result === 'string' &&
          /^0x[0-9a-f]+$/i.test(parsed.result)
        ) {
          currentHeight = Number.parseInt(parsed.result, 16);
          discoveryProvider = provider;
          break;
        }
      }
    }
    if (currentHeight === undefined || !discoveryProvider) {
      return reply.code(502).send({
        error:
          'Unable to retrieve a current block height from selected providers',
      });
    }

    const suppliedHeight = body['referenceHeight'];
    const referenceHeight =
      typeof suppliedHeight === 'number' &&
      Number.isSafeInteger(suppliedHeight) &&
      suppliedHeight >= 0
        ? suppliedHeight
        : currentHeight - config.playgroundReferenceHeightOffset;

    const height = Math.max(0, referenceHeight);
    const heightHex = `0x${height.toString(16)}`;
    const data: PlaygroundDiscoveryData = {
      referenceHeight: height,
      currentHeight,
      discoveryProviderId: discoveryProvider.id,
      discoveryProviderName: discoveryProvider.name,
    };

    let blockHash: string | undefined;
    for (const provider of providers) {
      const outcome = await executeDiscoveryRpc(
        provider,
        requestRpc('eth_getBlockByNumber', [heightHex, false]),
        new AbortController().signal,
      );
      const parsed = parseRpcResult(outcome.rawResponse);
      const block = isRecord(parsed?.result) ? parsed.result : undefined;
      if (block && typeof block['hash'] === 'string') {
        if (!blockHash) {
          blockHash = block['hash'];
        }
        data.blockHashMatches = data.blockHashMatches ?? {};
        data.blockHashMatches[provider.id] = block['hash'] === blockHash;
      }
    }
    data.blockHash = blockHash;

    if (blockHash) {
      const blockOutcome = await executeDiscoveryRpc(
        discoveryProvider,
        requestRpc('eth_getBlockByHash', [blockHash, true]),
        new AbortController().signal,
      );
      const block = parseRpcResult(blockOutcome.rawResponse)?.result;
      if (isRecord(block)) {
        if (typeof block['timestamp'] === 'string') {
          data.blockTimestamp = block['timestamp'];
        }
        const transactions = block['transactions'];
        if (Array.isArray(transactions) && transactions.length > 0) {
          data.transactionCount = transactions.length;
          for (const transaction of transactions) {
            if (typeof transaction === 'string') {
              data.transactionHash = transaction;
              data.transactionIndex = 0;
              break;
            }
            if (
              isRecord(transaction) &&
              typeof transaction['hash'] === 'string'
            ) {
              data.transactionHash = transaction['hash'];
              data.transactionIndex =
                typeof transaction['transactionIndex'] === 'string'
                  ? Number.parseInt(transaction['transactionIndex'], 16)
                  : 0;
              data.accountAddress =
                typeof transaction['from'] === 'string'
                  ? transaction['from']
                  : undefined;
              data.contractAddress =
                typeof transaction['to'] === 'string'
                  ? transaction['to']
                  : undefined;
              break;
            }
          }
        }
      }
    }

    if (!data.accountAddress || !data.contractAddress) {
      for (const provider of providers) {
        const outcome = await executeDiscoveryRpc(
          provider,
          requestRpc('eth_getBlockByNumber', [heightHex, true]),
          new AbortController().signal,
        );
        const block = parseRpcResult(outcome.rawResponse)?.result;
        if (!isRecord(block) || !Array.isArray(block['transactions'])) {
          continue;
        }
        data.transactionCount = block['transactions'].length;
        for (const transaction of block['transactions']) {
          if (!isRecord(transaction)) {
            continue;
          }
          data.accountAddress ??=
            typeof transaction['from'] === 'string'
              ? transaction['from']
              : undefined;
          if (!data.contractAddress && typeof transaction['to'] === 'string') {
            data.contractAddress = transaction['to'];
          }
          if (
            !data.transactionHash &&
            typeof transaction['hash'] === 'string'
          ) {
            data.transactionHash = transaction['hash'];
            data.transactionIndex =
              typeof transaction['transactionIndex'] === 'string'
                ? Number.parseInt(transaction['transactionIndex'], 16)
                : 0;
          }
          if (
            data.accountAddress &&
            data.contractAddress &&
            data.transactionHash
          ) {
            break;
          }
        }
        if (
          data.accountAddress &&
          data.contractAddress &&
          data.transactionHash
        ) {
          break;
        }
      }
    }

    if (!data.transactionHash) {
      for (let offset = 1; offset <= 10 && !data.transactionHash; offset++) {
        const earlierHeight = Math.max(0, height - offset);
        const earlierHeightHex = `0x${earlierHeight.toString(16)}`;

        for (const provider of providers) {
          const outcome = await executeDiscoveryRpc(
            provider,
            requestRpc('eth_getBlockByNumber', [earlierHeightHex, true]),
            new AbortController().signal,
          );
          const block = parseRpcResult(outcome.rawResponse)?.result;
          if (!isRecord(block) || !Array.isArray(block['transactions'])) {
            continue;
          }

          if (typeof block['hash'] === 'string') {
            data.blockHash = block['hash'];
          }
          data.referenceHeight = earlierHeight;
          data.transactionCount = block['transactions'].length;

          for (const transaction of block['transactions']) {
            if (!isRecord(transaction)) {
              continue;
            }
            if (typeof transaction['hash'] === 'string') {
              data.transactionHash = transaction['hash'];
              data.transactionIndex =
                typeof transaction['transactionIndex'] === 'string'
                  ? Number.parseInt(transaction['transactionIndex'], 16)
                  : 0;
            }
            data.accountAddress ??=
              typeof transaction['from'] === 'string'
                ? transaction['from']
                : undefined;
            data.contractAddress ??=
              typeof transaction['to'] === 'string'
                ? transaction['to']
                : undefined;
            if (data.transactionHash) {
              break;
            }
          }

          if (data.transactionHash) {
            break;
          }
        }
      }
    }

    Object.assign(
      data,
      await discoverRecentBscLogs(currentHeight, async (method, params) => {
        const outcome = await executeDiscoveryRpc(
          discoveryProvider,
          requestRpc(method, params),
          new AbortController().signal,
        );
        if (outcome.status !== 'success' && outcome.status !== 'null-result') {
          return undefined;
        }

        return parseRpcResult(outcome.rawResponse)?.result;
      }),
    );

    return {
      discovery: data,
      testCases: bscPlaygroundTestCases(data),
    };
  });

  app.post('/api/developer/playground/execute', async (request, reply) => {
    const body = parseBody(request);
    if (!isRecord(body)) {
      return reply.code(400).send({ error: 'Invalid execution request' });
    }

    const listener = listeners.get(
      typeof body['listenerId'] === 'string' ? body['listenerId'] : '',
    );
    if (!listener || !listener.enabled) {
      return reply.code(404).send({ error: 'Listener not found or disabled' });
    }

    const providerIds = Array.isArray(body['providerIds'])
      ? [
          ...new Set(
            body['providerIds'].filter(
              (value): value is string => typeof value === 'string',
            ),
          ),
        ]
      : [];
    const providers = providerIds
      .map((providerId) =>
        listener.endpoints.find(
          (endpoint) => endpoint.id === providerId && endpoint.enabled,
        ),
      )
      .filter(
        (endpoint): endpoint is UpstreamEndpoint => endpoint !== undefined,
      );
    if (providers.length !== providerIds.length) {
      return reply.code(400).send({
        error: 'One or more selected endpoints are no longer enabled',
      });
    }
    if (providers.length === 0) {
      return reply.code(400).send({ error: 'No enabled providers selected' });
    }

    const testCases = Array.isArray(body['testCases']) ? body['testCases'] : [];
    if (testCases.length === 0) {
      return reply.code(400).send({ error: 'No test cases selected' });
    }

    const executionId =
      typeof body['executionId'] === 'string'
        ? body['executionId']
        : randomUUID();
    const timeoutMs =
      typeof body['timeoutMs'] === 'number' &&
      Number.isFinite(body['timeoutMs'])
        ? Math.max(100, Math.min(120_000, Math.trunc(body['timeoutMs'])))
        : listener.timeoutMs;
    const handler = blockchainHandlers.get(listener.blockchain);
    if (!handler) {
      return reply.code(400).send({ error: 'Blockchain handler unavailable' });
    }

    const controller = new AbortController();
    const results: Array<Record<string, unknown>> = [];
    if (activeExecutions.has(executionId)) {
      return reply.code(409).send({ error: 'Execution already in progress' });
    }
    activeExecutions.set(executionId, { controller, results });
    const group = Symbol(`playground-${executionId}`);
    const safeConfig = {
      ...config,
      maxResponseBytes: Math.min(
        config.maxResponseBytes,
        config.playgroundMaxResponseBytes,
      ),
    };

    try {
      for (const testCaseValue of testCases) {
        const testCase = isRecord(testCaseValue) ? testCaseValue : {};
        const testCaseId =
          typeof testCase['id'] === 'string' ? testCase['id'] : '';
        const requestValue = testCase['request'];
        const executionTimestamp = new Date().toISOString();
        try {
          if (!isRecord(requestValue)) {
            throw new JsonRpcError(-32600, 'Invalid Request');
          }
          const requestText = JSON.stringify(requestValue);
          const validatedRequest = handler.validatePlaygroundRequest
            ? handler.validatePlaygroundRequest(requestValue)
            : handler.validateRequest(requestText);
          if (!BSC_PLAYGROUND_METHOD_ALLOWLIST.has(validatedRequest.method)) {
            throw new JsonRpcError(
              -32601,
              'Method is not enabled for playground requests',
              undefined,
              validatedRequest.id,
            );
          }

          const requestBody = requestText;
          const normalizationRules =
            handler.normalizationRules(validatedRequest);
          const providerOutcomes = await Promise.all(
            providers.map(async (endpoint): Promise<ProviderOutcome> => {
              const providerController = new AbortController();
              let contacted = false;
              const cancel = () =>
                providerController.abort(
                  controller.signal.reason ??
                    new Error('Playground execution cancelled'),
                );
              controller.signal.addEventListener('abort', cancel, {
                once: true,
              });
              if (controller.signal.aborted) {
                cancel();
              }

              try {
                const outcome = await playgroundSemaphore.run(
                  () =>
                    semaphore.run(
                      () => {
                        contacted = true;
                        return callProvider(
                          endpoint,
                          validatedRequest,
                          requestBody,
                          handler,
                          timeoutMs,
                          safeConfig,
                          providerController.signal,
                        );
                      },
                      group,
                      providerController.signal,
                    ),
                  group,
                  providerController.signal,
                );
                return { ...outcome, contacted };
              } catch (error) {
                return {
                  endpoint,
                  status: controller.signal.aborted
                    ? 'cancelled'
                    : 'unavailable',
                  error: error instanceof Error ? error.message : String(error),
                  contacted: false,
                };
              } finally {
                controller.signal.removeEventListener('abort', cancel);
              }
            }),
          );

          const resultResponses = providerOutcomes.map((provider) => ({
            provider,
            successful:
              provider.status === 'valid' &&
              provider.body !== undefined &&
              hasSuccessfulJsonRpcResult(provider.body),
          }));
          const successful = resultResponses.filter((item) => item.successful);
          const rules = normalizationRules;
          const rawDocuments = successful.map((item) => ({
            providerId: item.provider.endpoint.id,
            text: item.provider.body as string,
          }));
          const normalizedDocuments = successful
            .filter((item) => item.provider.normalized !== undefined)
            .map((item) => ({
              providerId: item.provider.endpoint.id,
              text: item.provider.normalized as string,
            }));
          const rawDifferences = compareJsonDocuments(rawDocuments);
          const normalizedDifferences =
            compareJsonDocuments(normalizedDocuments);
          const resolvedDifferences = rawDifferences.differences.filter(
            (difference) =>
              !normalizedDifferences.differences.some(
                (remaining) => remaining.path === difference.path,
              ),
          );
          let status: string;
          if (controller.signal.aborted) {
            status = 'cancelled';
          } else if (successful.length === 0) {
            status = 'no-successful-responses';
          } else if (successful.length === 1) {
            status = 'insufficient-responses';
          } else if (rawDifferences.differences.length === 0) {
            status = 'identical';
          } else if (normalizedDifferences.differences.length === 0) {
            status = 'identical-after-normalization';
          } else {
            status = 'json-differences';
          }

          results.push({
            executionId,
            testCaseId,
            request: requestValue,
            executionTimestamp,
            status,
            selectedProviders: providers.map((provider) => ({
              id: provider.id,
              name: provider.name,
            })),
            selectedProviderCount: providers.length,
            successfulResponseCount: successful.length,
            failedProviderCount: providers.length - successful.length,
            comparedResponseCount: successful.length,
            durationMs: providerOutcomes.reduce(
              (maximum, provider) =>
                Math.max(
                  maximum,
                  provider.latencyMs ?? provider.totalDurationMs ?? 0,
                ),
              0,
            ),
            providerOutcomes: resultResponses.map(
              ({ provider, successful: isSuccessful }) => {
                let providerStatus: string;
                if (isSuccessful) {
                  providerStatus =
                    parseRpcResult(provider.body ?? '')?.result === null
                      ? 'null-result'
                      : 'success';
                } else if (provider.status === 'valid') {
                  providerStatus = 'json-rpc-error';
                } else if (provider.httpStatus === 429) {
                  providerStatus = 'rate-limited';
                } else if (provider.httpStatus !== undefined) {
                  providerStatus = 'http-error';
                } else if (/timed out/i.test(provider.error ?? '')) {
                  providerStatus = 'timeout';
                } else if (/size limit/i.test(provider.error ?? '')) {
                  providerStatus = 'size-limit';
                } else if (provider.status === 'invalid') {
                  providerStatus = 'malformed-or-invalid-json-rpc';
                } else {
                  providerStatus = provider.status;
                }
                return {
                  providerId: provider.endpoint.id,
                  providerName: provider.endpoint.name,
                  status: providerStatus,
                  contacted: provider.contacted ?? false,
                  httpStatus: provider.httpStatus,
                  durationMs: provider.latencyMs ?? provider.totalDurationMs,
                  responseSize: Buffer.byteLength(
                    provider.body ?? provider.rawBody ?? '',
                  ),
                  rawResponse: provider.body ?? provider.rawBody ?? '',
                  normalizedResponse: provider.normalized,
                  transportError: provider.error,
                  incomplete: /size limit/i.test(provider.error ?? ''),
                };
              },
            ),
            normalizationRules: rules,
            rawDifferences,
            normalizedDifferences,
            resolvedDifferences,
            consensusEvaluations: evaluatePlaygroundConsensus(
              handler,
              validatedRequest,
              providerOutcomes,
            ),
          });
        } catch (error) {
          const errorCode = error instanceof JsonRpcError ? error.code : null;
          let errorStatus = 'execution-error';
          if (errorCode === -32601) {
            errorStatus = 'unsupported-rpc-method';
          } else if (errorCode === -32600 || errorCode === -32602) {
            errorStatus = 'invalid-request';
          }
          results.push({
            executionId,
            testCaseId,
            request: requestValue,
            executionTimestamp,
            status: errorStatus,
            error: {
              code: errorCode,
              message: error instanceof Error ? error.message : String(error),
            },
            selectedProviders: providers.map((provider) => ({
              id: provider.id,
              name: provider.name,
            })),
            selectedProviderCount: providers.length,
            successfulResponseCount: 0,
            failedProviderCount: 0,
            comparedResponseCount: 0,
            durationMs: 0,
            providerOutcomes: providers.map((provider) => ({
              providerId: provider.id,
              providerName: provider.name,
              status: 'not-dispatched',
              contacted: false,
              durationMs: 0,
              responseSize: 0,
              rawResponse: '',
              transportError: 'Request rejected before provider dispatch',
              incomplete: false,
            })),
            normalizationRules: [],
            rawDifferences: { differences: [], truncated: false },
            normalizedDifferences: {
              differences: [],
              truncated: false,
            },
            resolvedDifferences: [],
          });
        }
      }

      return {
        executionId,
        cancelled: controller.signal.aborted,
        results,
      };
    } finally {
      activeExecutions.delete(executionId);
    }
  });

  app.get<{ Params: { executionId: string }; Querystring: { after?: string } }>(
    '/api/developer/playground/execute/:executionId/progress',
    async (request, reply) => {
      const execution = activeExecutions.get(request.params.executionId);
      if (!execution) {
        return reply.code(404).send({ error: 'Execution not found' });
      }

      const after = Number(request.query.after ?? 0);
      if (!Number.isSafeInteger(after) || after < 0) {
        return reply.code(400).send({ error: 'Invalid progress offset' });
      }

      reply.header('Cache-Control', 'no-store');
      return {
        results: execution.results.slice(after),
        nextOffset: execution.results.length,
      };
    },
  );

  app.post<{ Params: { executionId: string } }>(
    '/api/developer/playground/execute/:executionId/cancel',
    async (request, reply) => {
      const execution = activeExecutions.get(request.params.executionId);
      if (!execution) {
        return reply.code(404).send({ error: 'Execution not found' });
      }
      execution.controller.abort();
      return { executionId: request.params.executionId, cancelled: true };
    },
  );
}

function requestRpc(method: string, params: unknown[]): JsonRpcRequest {
  return { jsonrpc: '2.0', id: randomUUID(), method, params };
}

interface JsonDifference {
  path: string;
  values: Record<string, string>;
}

type ComparisonValue =
  | { kind: 'object'; value: Map<string, ComparisonValue> }
  | { kind: 'array'; value: ComparisonValue[] }
  | { kind: 'number'; value: string }
  | { kind: 'string' | 'boolean' | 'null'; value: string };

function compareJsonDocuments(
  documents: Array<{ providerId: string; text: string }>,
): { differences: JsonDifference[]; truncated: boolean } {
  const parsed: Array<{ providerId: string; value: ComparisonValue }> = [];
  for (const document of documents) {
    try {
      parsed.push({
        providerId: document.providerId,
        value: parseComparisonJson(document.text),
      });
    } catch {
      continue;
    }
  }
  if (parsed.length < 2) {
    return { differences: [], truncated: false };
  }

  const differences: JsonDifference[] = [];
  let visited = 0;
  const stack: Array<{
    path: string;
    nodes: Array<{ providerId: string; value?: ComparisonValue }>;
  }> = [{ path: '$', nodes: parsed }];
  while (stack.length > 0) {
    if (visited++ >= 10000 || differences.length >= 100) {
      return { differences, truncated: true };
    }
    const current = stack.pop();
    if (!current) {
      break;
    }

    const values = current.nodes.map((node) => node.value);
    if (values.every((value) => comparisonValuesEqual(values[0], value))) {
      continue;
    }

    if (values.every((value) => value?.kind === 'object')) {
      const keys = new Set<string>();
      for (const value of values) {
        if (value?.kind === 'object') {
          for (const key of value.value.keys()) {
            keys.add(key);
          }
        }
      }
      for (const key of [...keys].sort().reverse()) {
        stack.push({
          path: `${current.path}[${JSON.stringify(key)}]`,
          nodes: current.nodes.map((node) => ({
            providerId: node.providerId,
            value:
              node.value?.kind === 'object'
                ? node.value.value.get(key)
                : undefined,
          })),
        });
      }
      continue;
    }
    if (values.every((value) => value?.kind === 'array')) {
      const maxLength = Math.max(
        ...values.map((value) =>
          value?.kind === 'array' ? value.value.length : 0,
        ),
      );
      for (let index = maxLength - 1; index >= 0; index--) {
        stack.push({
          path: `${current.path}[${index}]`,
          nodes: current.nodes.map((node) => ({
            providerId: node.providerId,
            value:
              node.value?.kind === 'array'
                ? node.value.value[index]
                : undefined,
          })),
        });
      }
      continue;
    }
    differences.push({
      path: current.path,
      values: Object.fromEntries(
        current.nodes.map((node) => [
          node.providerId,
          formatComparisonValue(node.value),
        ]),
      ),
    });
  }
  return { differences, truncated: false };
}

function comparisonValuesEqual(
  left: ComparisonValue | undefined,
  right: ComparisonValue | undefined,
): boolean {
  if (!left || !right) {
    return left === right;
  }
  if (left.kind !== right.kind) {
    return false;
  }
  if (left.kind === 'object' && right.kind === 'object') {
    return (
      left.value.size === right.value.size &&
      [...left.value.keys()].every(
        (key) =>
          right.value.has(key) &&
          comparisonValuesEqual(left.value.get(key), right.value.get(key)),
      )
    );
  }
  if (left.kind === 'array' && right.kind === 'array') {
    return (
      left.value.length === right.value.length &&
      left.value.every((value, index) =>
        comparisonValuesEqual(value, right.value[index]),
      )
    );
  }
  return left.value === right.value;
}

function formatComparisonValue(value?: ComparisonValue): string {
  if (!value) {
    return '(missing)';
  }
  if (value.kind === 'object') {
    return '{…}';
  }
  if (value.kind === 'array') {
    return '[…]';
  }
  return value.kind === 'string' ? JSON.stringify(value.value) : value.value;
}

function parseComparisonJson(text: string): ComparisonValue {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, {
    allowTrailingComma: false,
    disallowComments: true,
    allowEmptyContent: false,
  });
  if (!root || errors.length > 0) {
    throw new SyntaxError('Malformed JSON response');
  }
  return comparisonNodeValue(root, text);
}

function comparisonNodeValue(node: JsonNode, text: string): ComparisonValue {
  if (node.type === 'object') {
    const entries = new Map<string, ComparisonValue>();
    for (const property of node.children ?? []) {
      const [keyNode, valueNode] = property.children ?? [];
      if (keyNode?.type === 'string' && valueNode) {
        entries.set(
          String(keyNode.value),
          comparisonNodeValue(valueNode, text),
        );
      }
    }
    return { kind: 'object', value: entries };
  }
  if (node.type === 'array') {
    return {
      kind: 'array',
      value: (node.children ?? []).map((child) =>
        comparisonNodeValue(child, text),
      ),
    };
  }
  if (node.type === 'number') {
    return {
      kind: 'number',
      value: text.slice(node.offset, node.offset + node.length),
    };
  }
  if (node.type === 'string') {
    return { kind: 'string', value: String(node.value) };
  }
  if (node.type === 'boolean') {
    return { kind: 'boolean', value: String(node.value) };
  }
  return { kind: 'null', value: 'null' };
}

function parseRpcResult(
  raw: string,
): { result?: unknown; error?: unknown } | undefined {
  try {
    const value = JSON.parse(raw);
    return isRecord(value)
      ? (value as { result?: unknown; error?: unknown })
      : undefined;
  } catch {
    return undefined;
  }
}

function hasSuccessfulJsonRpcResult(raw: string): boolean {
  const parsed = parseRpcResult(raw);
  return (
    parsed !== undefined &&
    Object.prototype.hasOwnProperty.call(parsed, 'result') &&
    !Object.prototype.hasOwnProperty.call(parsed, 'error')
  );
}

async function executeJsonRpc(
  provider: UpstreamEndpoint,
  rpcRequest: JsonRpcRequest,
  config: GatewayConfig,
  signal: AbortSignal,
  timeoutMs = 10_000,
): Promise<ProviderExecution> {
  const started = performance.now();
  const timestamp = new Date().toISOString();
  const body = JSON.stringify(rpcRequest);
  try {
    const result = await postUpstream(provider, body, {
      timeoutMs,
      maxResponseBytes: config.playgroundMaxResponseBytes,
      allowPrivate: config.managementApi.allowPrivateUpstreams,
      signal,
    });
    const durationMs = Math.round(performance.now() - started);
    const parsed = parseRpcResult(result.body);
    if (!parsed) {
      return {
        providerId: provider.id,
        providerName: provider.name,
        executionTimestamp: timestamp,
        status: 'malformed',
        httpStatus: result.statusCode,
        durationMs,
        responseSize: Buffer.byteLength(result.body),
        rawResponse: result.body,
        incomplete: false,
      };
    }
    if (Object.prototype.hasOwnProperty.call(parsed, 'error')) {
      const error = isRecord(parsed.error) ? parsed.error : undefined;
      return {
        providerId: provider.id,
        providerName: provider.name,
        executionTimestamp: timestamp,
        status: 'json-rpc-error',
        httpStatus: result.statusCode,
        durationMs,
        responseSize: Buffer.byteLength(result.body),
        rawResponse: result.body,
        jsonRpcError:
          error &&
          typeof error['code'] === 'number' &&
          typeof error['message'] === 'string'
            ? {
                code: error['code'],
                message: error['message'],
                data: error['data'],
              }
            : undefined,
        incomplete: false,
      };
    }
    if (!Object.prototype.hasOwnProperty.call(parsed, 'result')) {
      return {
        providerId: provider.id,
        providerName: provider.name,
        executionTimestamp: timestamp,
        status: 'malformed',
        httpStatus: result.statusCode,
        durationMs,
        responseSize: Buffer.byteLength(result.body),
        rawResponse: result.body,
        incomplete: false,
      };
    }
    return {
      providerId: provider.id,
      providerName: provider.name,
      executionTimestamp: timestamp,
      status: parsed.result === null ? 'null-result' : 'success',
      httpStatus: result.statusCode,
      durationMs,
      responseSize: Buffer.byteLength(result.body),
      rawResponse: result.body,
      incomplete: false,
    };
  } catch (error) {
    const durationMs = Math.round(performance.now() - started);
    if (signal.aborted) {
      return {
        providerId: provider.id,
        providerName: provider.name,
        executionTimestamp: timestamp,
        status: 'cancelled',
        durationMs,
        responseSize: 0,
        rawResponse: '',
        transportError: 'Execution cancelled',
        incomplete: false,
      };
    }
    if (error instanceof UpstreamHttpError) {
      const rateLimited = error.statusCode === 429;
      return {
        providerId: provider.id,
        providerName: provider.name,
        executionTimestamp: timestamp,
        status: rateLimited ? 'rate-limited' : 'http-error',
        httpStatus: error.statusCode,
        durationMs,
        responseSize: Buffer.byteLength(error.body),
        rawResponse: error.body,
        transportError: error.message,
        incomplete: false,
      };
    }
    const message = error instanceof Error ? error.message : String(error);
    if (/timed out/i.test(message)) {
      return {
        providerId: provider.id,
        providerName: provider.name,
        executionTimestamp: timestamp,
        status: 'timeout',
        durationMs,
        responseSize: 0,
        rawResponse: '',
        transportError: message,
        incomplete: false,
      };
    }
    if (/exceeds size limit/i.test(message)) {
      return {
        providerId: provider.id,
        providerName: provider.name,
        executionTimestamp: timestamp,
        status: 'size-limit',
        durationMs,
        responseSize: config.playgroundMaxResponseBytes,
        rawResponse: '',
        transportError: message,
        incomplete: true,
      };
    }
    return {
      providerId: provider.id,
      providerName: provider.name,
      executionTimestamp: timestamp,
      status: 'transport-error',
      durationMs,
      responseSize: 0,
      rawResponse: '',
      transportError: message,
      incomplete: false,
    };
  }
}
