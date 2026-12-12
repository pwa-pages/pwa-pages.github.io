import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { parseTree } from 'jsonc-parser';
import type { FastifyInstance } from 'fastify';
import {
  isValidQuorum,
  parseStrictJson,
  StrictEqualityConsensusStrategy,
  type JsonNormalizationRule,
} from '@quorum-gate/core';
import {
  JsonRpcError,
  type BlockchainHandlerRegistry,
} from '@quorum-gate/blockchain';
import type {
  RpcListener,
  VerificationDetails,
  VerificationRecord,
} from '@quorum-gate/shared-types';
import type { GatewayConfig } from './config';
import type { GatewayRepository } from './repository';
import type { UpstreamSemaphore } from './upstream-semaphore';
import type { MonitoringQueue } from './monitoring';
import type { ProviderOutcome } from './diagnostics';
import { createDiagnostics } from './diagnostics';
import { collectProviderOutcomes } from './rpc-verification';
import { isRecord, jsonRpcError } from './errors';

type ProviderOutcomeStatus =
  | 'matching'
  | 'disagreeing'
  | 'unresolved'
  | 'invalid'
  | 'timed-out'
  | 'unavailable'
  | 'cancelled'
  | 'response'
  | 'rate-limited'
  | 'http-error'
  | 'not-dispatched';

function providerOutcomeStatus(
  provider: ProviderOutcome,
  success: boolean,
  exactAgreement: boolean,
  matchingEndpointIds: Set<string>,
): ProviderOutcomeStatus {
  if (!provider.contacted) {
    return 'not-dispatched';
  }
  if (provider.status === 'unavailable' && provider.httpStatus === 429) {
    return 'rate-limited';
  }
  if (
    provider.status === 'unavailable' &&
    provider.httpStatus !== undefined &&
    provider.httpStatus >= 400
  ) {
    return 'http-error';
  }
  if (provider.status === 'valid') {
    if (success && exactAgreement) {
      if (matchingEndpointIds.has(provider.endpoint.id)) {
        return 'matching';
      }

      return 'disagreeing';
    }

    return 'response';
  }

  return provider.status;
}

export interface RpcRouteContext {
  app: FastifyInstance;
  config: GatewayConfig;
  repository: GatewayRepository;
  listeners: Map<string, RpcListener>;
  blockchainHandlers: BlockchainHandlerRegistry;
  semaphore: UpstreamSemaphore;
  monitoring: MonitoringQueue;
}

export function registerRpcRoute(ctx: RpcRouteContext): void {
  const {
    app,
    config,
    repository,
    listeners,
    blockchainHandlers,
    semaphore,
    monitoring,
  } = ctx;
  app.post<{ Params: { listenerSlug: string } }>(
    '/rpc/:listenerSlug',
    async (request, reply) => {
      const listener = [...listeners.values()].find(
        (item) => item.slug === request.params.listenerSlug,
      );
      if (!listener || !listener.enabled) {
        if (listener) {
          monitoring.enqueue(() =>
            repository.recordVerification({
              listenerId: listener.id,
              timestamp: new Date().toISOString(),
              success: false,
              outcome: 'rejected',
              agreeingProviders: 0,
              totalProviders: listener.endpoints.filter(
                (endpoint) => endpoint.enabled,
              ).length,
              durationMs: 0,
              timedOutProviders: 0,
              disagreements: 0,
              details: null,
            }),
          );
        }
        return reply
          .code(404)
          .type('application/json')
          .send(
            jsonRpcError(null, -32004, 'RPC listener not found or disabled'),
          );
      }
      const snapshot = listener;
      const handler = blockchainHandlers.get(snapshot.blockchain);
      const started = performance.now();
      const batchId = randomUUID();
      const endpoints = snapshot.endpoints.filter(
        (endpoint) => endpoint.enabled,
      );
      const deadline = started + snapshot.timeoutMs;
      const processEntry = async (
        entry: unknown,
        body: string,
        parentBatchId: string | null,
        parseError = false,
      ): Promise<string | undefined> => {
        const entryStarted = performance.now();
        let isNotification = false;
        const notificationCandidate =
          isRecord(entry) &&
          entry.jsonrpc === '2.0' &&
          typeof entry.method === 'string' &&
          (entry.params === undefined ||
            Array.isArray(entry.params) ||
            isRecord(entry.params)) &&
          !Object.prototype.hasOwnProperty.call(entry, 'id');
        let response: string | undefined;
        let outcome: 'success' | 'failed' | 'rejected' = 'rejected';
        let details: VerificationDetails | null = null;
        let providerOutcomes: ProviderOutcome[] = [];
        let groups: Array<{ endpointIds: string[] }> = [];
        let rules: JsonNormalizationRule[] = [];
        let agreeingProviders = 0;
        let disagreements = 0;
        let errorCode: number | null = null;
        try {
          if (parseError) {
            throw new JsonRpcError(-32700, 'Parse error');
          }
          let validatedEntry = entry;
          if (parentBatchId !== null) {
            try {
              validatedEntry = parseStrictJson(body);
            } catch {
              throw new JsonRpcError(-32600, 'Invalid Request');
            }
          }
          isNotification = notificationCandidate;
          if (!handler) {
            throw new JsonRpcError(-32005, 'Blockchain handler unavailable');
          }
          const validationBody =
            isNotification && isRecord(entry)
              ? JSON.stringify({ ...entry, id: null })
              : body;
          const validationValue =
            isNotification && isRecord(validatedEntry)
              ? { ...validatedEntry, id: null }
              : validatedEntry;
          const rpcRequest = handler.validateParsedRequest
            ? handler.validateParsedRequest(validationValue)
            : handler.validateRequest(validationBody);
          if (!isValidQuorum(snapshot.quorum, endpoints.length)) {
            errorCode = -32001;
            response = jsonRpcError(
              rpcRequest.id,
              -32001,
              'Invalid quorum configuration',
              {
                required: snapshot.quorum,
                enabled: endpoints.length,
              },
            );
          } else {
            rules = handler.normalizationRules(rpcRequest);
            const strategy =
              handler.consensusStrategy?.(rpcRequest) ??
              new StrictEqualityConsensusStrategy();
            providerOutcomes = await collectProviderOutcomes(
              endpoints,
              snapshot.quorum,
              Math.max(0, deadline - performance.now()),
              rpcRequest,
              validationBody,
              handler,
              config,
              semaphore,
              strategy,
            );
            for (const provider of providerOutcomes) {
              if (!provider.contacted || provider.status === 'cancelled') {
                continue;
              }
              monitoring.enqueue(() =>
                repository.recordProviderHealth(
                  provider.endpoint.id,
                  snapshot.id,
                  provider.latencyMs ?? null,
                  provider.error ?? null,
                ),
              );
            }
            const valid = providerOutcomes.filter(
              (
                provider,
              ): provider is ProviderOutcome & {
                body: string;
                normalized: string;
              } =>
                provider.body !== undefined &&
                provider.normalized !== undefined,
            );
            const decision = strategy.evaluate({
              responses: valid.map((provider) => ({
                endpointId: provider.endpoint.id,
                original: provider.body,
                normalized: provider.normalized,
              })),
              requiredQuorum: snapshot.quorum,
              totalEndpoints: endpoints.length,
              remainingEndpoints: 0,
              finished: true,
            });
            if (decision.state === 'pending') {
              throw new Error(
                'Consensus strategy returned pending after collection finished',
              );
            }
            groups = decision.groups;
            agreeingProviders = decision.supportingEndpoints.length;
            disagreements = decision.disagreeingEndpoints.length;
            const selected =
              decision.state === 'accepted'
                ? valid.find(
                    (provider) => provider.endpoint.id === decision.endpointId,
                  )
                : undefined;
            if (decision.state === 'accepted' && !selected) {
              throw new Error(
                'Consensus strategy selected an unavailable response',
              );
            }
            const success = selected !== undefined;
            outcome = success ? 'success' : 'failed';
            if (!success) {
              errorCode = -32001;
            }
            const matching = new Set(
              success && strategy.agreement === 'exact'
                ? decision.supportingEndpoints
                : [],
            );
            details = {
              groups: decision.groups.map((group) => ({
                ...group,
                count: group.endpointIds.length,
              })),
              ...(selected ? { agreedResponse: selected.body } : {}),
              consensus: {
                strategy: strategy.id,
                agreement: strategy.agreement,
                requiredQuorum: snapshot.quorum,
                validResponses: decision.validResponses,
                decision: decision.state,
                ...(decision.state === 'accepted'
                  ? { selectedEndpoint: decision.endpointId }
                  : { rejectionReason: decision.reason }),
                ...(decision.diagnostics
                  ? { diagnostics: decision.diagnostics }
                  : {}),
              },
              outcomes: providerOutcomes.map((provider) => ({
                endpointId: provider.endpoint.id,
                endpointName: provider.endpoint.name,
                status: providerOutcomeStatus(
                  provider,
                  success,
                  strategy.agreement === 'exact',
                  matching,
                ),
              })),
            };
            response = selected
              ? selected.body
              : jsonRpcError(
                  rpcRequest.id,
                  -32001,
                  'Quorum verification failed',
                  {
                    required: snapshot.quorum,
                    agreeing: agreeingProviders,
                    groups: details?.groups.map((group) => group.count) ?? [],
                  },
                );
          }
        } catch (error) {
          if (error instanceof JsonRpcError) {
            errorCode = error.code;
            response = jsonRpcError(
              error.id,
              error.code,
              error.message,
              error.data,
            );
          } else {
            app.log.error({ err: error }, 'RPC request failed');
            errorCode = -32603;
            const id =
              isRecord(entry) &&
              (typeof entry.id === 'string' ||
                (typeof entry.id === 'number' &&
                  Number.isSafeInteger(entry.id)) ||
                entry.id === null)
                ? entry.id
                : null;
            response = jsonRpcError(id, -32603, 'Internal error');
          }
        } finally {
          const outgoing = isNotification ? undefined : response;
          const record: Omit<VerificationRecord, 'id'> = {
            listenerId: snapshot.id,
            timestamp: new Date().toISOString(),
            success: outcome === 'success',
            outcome,
            batchId: parentBatchId,
            errorCode,
            method:
              isRecord(entry) &&
              typeof entry.method === 'string' &&
              handler?.supportedMethods().includes(entry.method)
                ? entry.method
                : null,
            agreeingProviders,
            totalProviders: endpoints.length,
            durationMs: performance.now() - entryStarted,
            timedOutProviders: providerOutcomes.filter(
              (provider) => provider.status === 'timed-out',
            ).length,
            disagreements,
            details,
          };
          if (snapshot.diagnosticResponses ?? config.diagnosticResponses) {
            try {
              const diagnosticOutcomes = endpoints.map(
                (endpoint) =>
                  providerOutcomes.find(
                    (provider) => provider.endpoint.id === endpoint.id,
                  ) ?? { endpoint, status: 'unavailable' as const },
              );
              const diagnostics = createDiagnostics(
                diagnosticOutcomes,
                groups,
                rules,
                body,
                outgoing,
                details?.consensus,
              );
              monitoring.enqueue(() =>
                repository.recordVerification(
                  record,
                  diagnostics,
                  config.diagnosticMaxRecords,
                ),
              );
            } catch (error) {
              app.log.error(
                { err: error },
                'Unable to prepare request diagnostics',
              );
              monitoring.enqueue(() => repository.recordVerification(record));
            }
          } else {
            monitoring.enqueue(() => repository.recordVerification(record));
          }
        }
        return isNotification ? undefined : response;
      };
      let payload: unknown;
      const rawBody =
        typeof request.body === 'string'
          ? request.body
          : JSON.stringify(request.body);
      try {
        payload = JSON.parse(rawBody);
        if (!Array.isArray(payload)) {
          payload = parseStrictJson(rawBody);
        }
      } catch {
        const response = await processEntry(undefined, rawBody, null, true);
        return reply.type('application/json').send(response);
      }
      if (Array.isArray(payload)) {
        if (payload.length === 0 || payload.length > config.maxBatchSize) {
          const response = await processEntry(payload, rawBody, batchId);
          return reply.type('application/json').send(response);
        }
        const nodes = parseTree(rawBody)?.children;
        if (!nodes || nodes.length !== payload.length) {
          const response = await processEntry(undefined, rawBody, null, true);
          return reply.type('application/json').send(response);
        }
        const responses: Array<string | undefined> = new Array(payload.length);
        let next = 0;
        const workers = Math.max(
          1,
          Math.floor(
            config.maxConcurrentUpstreamRequests /
              Math.max(
                1,
                Math.min(
                  endpoints.length,
                  config.maxConcurrentUpstreamRequests,
                ),
              ),
          ),
        );
        await Promise.all(
          Array.from(
            { length: Math.min(workers, payload.length) },
            async () => {
              while (next < payload.length) {
                const index = next++;
                const node = nodes[index];
                responses[index] = await processEntry(
                  payload[index],
                  rawBody.slice(node.offset, node.offset + node.length),
                  batchId,
                );
              }
            },
          ),
        );
        const present = responses.filter(
          (response): response is string => response !== undefined,
        );
        if (!present.length) {
          return reply.code(204).send();
        }
        return reply.type('application/json').send(`[${present.join(',')}]`);
      }
      const response = await processEntry(payload, rawBody, null);
      if (response === undefined) {
        return reply.code(204).send();
      }
      return reply.type('application/json').send(response);
    },
  );
}
