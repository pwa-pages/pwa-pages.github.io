import { randomUUID, timingSafeEqual } from 'node:crypto';
import { extname } from 'node:path';
import Fastify, {
  type FastifyReply,
  type FastifyInstance,
  type FastifyRequest,
} from 'fastify';
import fastifyStatic from '@fastify/static';
import {
  canonicalJson,
  parseStrictJson,
  verifyQuorum,
} from '@quorum-gate/core';
import { BscRpcHandler } from '@quorum-gate/blockchain-bsc';
import {
  BlockchainHandlerRegistry,
  JsonRpcError,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type BlockchainRpcHandler,
} from '@quorum-gate/blockchain';
import type {
  ConfigurationExport,
  EndpointTestResult,
  RpcListener,
  UpstreamEndpoint,
  VerificationRecord,
} from '@quorum-gate/shared-types';
import type { GatewayConfig } from './config';
import { DEFAULT_CONFIG } from './config';
import { GatewayRepository } from './repository';
import { postUpstream, validateEndpointUrl } from './upstream';

interface CreateAppOptions {
  dashboardPath?: string;
  config?: Partial<GatewayConfig>;
  repository?: GatewayRepository;
}

interface ProviderOutcome {
  endpoint: UpstreamEndpoint;
  response?: JsonRpcResponse;
  body?: string;
  latencyMs?: number;
  error?: string;
  timedOut: boolean;
}

class BadRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadRequestError';
  }
}

const blockchainHandlers = new BlockchainHandlerRegistry();
blockchainHandlers.register(new BscRpcHandler());

class UpstreamSemaphore {
  private active = 0;
  private readonly queue: Array<{
    resolve: () => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(
    private readonly limit: number,
    private readonly maximumQueued: number,
  ) {}

  async run<T>(operation: () => Promise<T>, timeoutMs: number): Promise<T> {
    if (this.active < this.limit) {
      this.active++;
    } else {
      if (this.queue.length >= this.maximumQueued) {
        throw new Error('Upstream concurrency queue is full');
      }
      await new Promise<void>((resolve, reject) => {
        const entry = {
          resolve,
          reject,
          timer: setTimeout(() => {
            const index = this.queue.indexOf(entry);
            if (index >= 0) this.queue.splice(index, 1);
            reject(new Error('Upstream request timed out while queued'));
          }, timeoutMs),
        };
        this.queue.push(entry);
      });
    }
    try {
      return await operation();
    } finally {
      const next = this.queue.shift();
      if (next) {
        clearTimeout(next.timer);
        next.resolve();
      } else {
        this.active--;
      }
    }
  }
}

export function createApp(options: CreateAppOptions = {}): FastifyInstance {
  const config: GatewayConfig = {
    ...DEFAULT_CONFIG,
    ...options.config,
    managementApi: {
      ...DEFAULT_CONFIG.managementApi,
      ...options.config?.managementApi,
    },
  };
  const repository =
    options.repository ?? new GatewayRepository(config.databasePath);
  const listeners = new Map(
    repository
      .listListeners()
      .map((listener) => normalizeListener(listener, true))
      .map((listener) => [listener.id, listener]),
  );
  const app = Fastify({
    logger: { level: config.logLevel },
    bodyLimit: config.maxRequestBytes,
  });
  app.setErrorHandler((error, _request, reply) => {
    app.log.warn({ err: error }, 'Request rejected');
    const candidateStatus =
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      typeof error.statusCode === 'number'
        ? error.statusCode
        : undefined;
    const statusCode =
      candidateStatus !== undefined &&
      candidateStatus >= 400 &&
      candidateStatus < 600
        ? candidateStatus
        : error instanceof BadRequestError
          ? 400
          : 500;
    return reply.code(statusCode).send({
      error:
        statusCode === 413
          ? 'Request body exceeds size limit'
          : statusCode >= 500
            ? 'Internal Server Error'
            : error instanceof Error
              ? error.message
              : 'Request rejected',
    });
  });
  const semaphore = new UpstreamSemaphore(
    config.maxConcurrentUpstreamRequests,
    config.maxConcurrentUpstreamRequests * 4,
  );
  const monitoringQueue: Array<() => void> = [];
  let droppedMonitoringEvents = 0;
  let monitoringScheduled = false;
  let lastHistoryPrune = 0;
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (_request, body, done) => done(null, body),
  );

  const flushMonitoring = (): void => {
    monitoringScheduled = false;
    const batch = monitoringQueue.splice(0, 50);
    for (const persist of batch) {
      try {
        persist();
      } catch (error) {
        app.log.error({ err: error }, 'Unable to persist monitoring record');
      }
    }
    if (monitoringQueue.length) scheduleMonitoring();
  };
  const scheduleMonitoring = (): void => {
    if (!monitoringScheduled) {
      monitoringScheduled = true;
      setImmediate(flushMonitoring);
    }
  };
  const enqueueMonitoring = (persist: () => void): void => {
    if (monitoringQueue.length >= config.monitoringQueueSize) {
      droppedMonitoringEvents++;
      return;
    }
    monitoringQueue.push(persist);
    scheduleMonitoring();
  };

  app.get('/api/health', async () => ({ status: 'ok' }));
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/') || request.url === '/api/health') {
      return;
    }
    if (!config.managementApi.bearerToken) {
      return reply.code(503).send({
        error: 'Management API authentication is not configured',
      });
    }
    const expected = Buffer.from(config.managementApi.bearerToken);
    const supplied = Buffer.from(
      request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '',
    );
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
  });

  app.get('/api/blockchains', async () =>
    blockchainHandlers.list().map((handler) => ({
      id: handler.chainId,
      name: handler.name,
      methods: handler.supportedMethods(),
    })),
  );

  app.get('/api/listeners', async () =>
    [...listeners.values()].map((listener) =>
      listenerForApi(listener, repository),
    ),
  );
  app.get<{ Params: { id: string } }>(
    '/api/listeners/:id',
    async (request, reply) => {
      const listener = listeners.get(request.params.id);
      if (!listener)
        return reply.code(404).send({ error: 'Listener not found' });
      return listenerForApi(listener, repository);
    },
  );
  app.post('/api/listeners', async (request, reply) => {
    const input = parseBody(request);
    const listener = normalizeListener(input, true);
    if (listeners.has(listener.id)) {
      return reply.code(409).send({ error: 'Listener ID already exists' });
    }
    return saveListenerSet(app, reply, repository, listeners, [
      ...listeners.values(),
      listener,
    ]);
  });
  app.put<{ Params: { id: string } }>(
    '/api/listeners/:id',
    async (request, reply) => {
      const existing = listeners.get(request.params.id);
      if (!existing)
        return reply.code(404).send({ error: 'Listener not found' });
      const prepared = withPreservedCredentials(parseBody(request), existing);
      const listener = normalizeListener(prepared, true);
      if (listener.id !== existing.id) {
        return reply.code(400).send({ error: 'Listener ID cannot be changed' });
      }
      return saveListenerSet(
        app,
        reply,
        repository,
        listeners,
        [...listeners.values()].map((item) =>
          item.id === listener.id ? listener : item,
        ),
      );
    },
  );
  app.delete<{ Params: { id: string } }>(
    '/api/listeners/:id',
    async (request, reply) => {
      if (!listeners.has(request.params.id)) {
        return reply.code(404).send({ error: 'Listener not found' });
      }
      return saveListenerSet(
        app,
        reply,
        repository,
        listeners,
        [...listeners.values()].filter((item) => item.id !== request.params.id),
        204,
      );
    },
  );

  app.post<{ Params: { id: string }; Body: { enabled: boolean } }>(
    '/api/listeners/:id/enabled',
    async (request, reply) => {
      const current = listeners.get(request.params.id);
      if (!current)
        return reply.code(404).send({ error: 'Listener not found' });
      const body = parseBody(request);
      if (!isRecord(body) || typeof body['enabled'] !== 'boolean') {
        return reply.code(400).send({ error: 'enabled must be a boolean' });
      }
      const next = { ...current, enabled: body['enabled'] };
      return saveListenerSet(
        app,
        reply,
        repository,
        listeners,
        [...listeners.values()].map((item) =>
          item.id === next.id ? next : item,
        ),
      );
    },
  );
  app.post<{ Params: { id: string }; Body: { endpointId: string } }>(
    '/api/listeners/:id/primary',
    async (request, reply) => {
      const current = listeners.get(request.params.id);
      if (!current)
        return reply.code(404).send({ error: 'Listener not found' });
      const body = parseBody(request);
      if (!isRecord(body) || typeof body['endpointId'] !== 'string') {
        return reply.code(400).send({ error: 'endpointId is required' });
      }
      const target = current.endpoints.find(
        (endpoint) => endpoint.id === body['endpointId'],
      );
      if (!target || !target.enabled) {
        return reply
          .code(400)
          .send({ error: 'Primary endpoint must be enabled' });
      }
      const next = {
        ...current,
        endpoints: current.endpoints.map((endpoint) => ({
          ...endpoint,
          role: endpoint.id === target.id ? 'primary' : 'validator',
        })),
      } satisfies RpcListener;
      return saveListenerSet(
        app,
        reply,
        repository,
        listeners,
        [...listeners.values()].map((item) =>
          item.id === next.id ? next : item,
        ),
      );
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/listeners/:id/endpoints',
    async (request, reply) => {
      const current = listeners.get(request.params.id);
      if (!current)
        return reply.code(404).send({ error: 'Listener not found' });
      const endpoint = normalizeEndpoint(
        withPreservedEndpointCredentials(parseBody(request), current.endpoints),
      );
      if (current.endpoints.some((item) => item.id === endpoint.id)) {
        return reply.code(409).send({ error: 'Endpoint ID already exists' });
      }
      const endpoints = current.endpoints.map((item) => ({
        ...item,
        ...(endpoint.role === 'primary' ? { role: 'validator' as const } : {}),
      }));
      const next = { ...current, endpoints: [...endpoints, endpoint] };
      return saveListenerSet(
        app,
        reply,
        repository,
        listeners,
        [...listeners.values()].map((item) =>
          item.id === next.id ? next : item,
        ),
      );
    },
  );
  app.put<{ Params: { id: string; endpointId: string } }>(
    '/api/listeners/:id/endpoints/:endpointId',
    async (request, reply) => {
      const current = listeners.get(request.params.id);
      if (!current)
        return reply.code(404).send({ error: 'Listener not found' });
      const endpoint = normalizeEndpoint(parseBody(request));
      if (endpoint.id !== request.params.endpointId) {
        return reply.code(400).send({ error: 'Endpoint ID cannot be changed' });
      }
      if (!current.endpoints.some((item) => item.id === endpoint.id)) {
        return reply.code(404).send({ error: 'Endpoint not found' });
      }
      const next = {
        ...current,
        endpoints: current.endpoints.map((item) =>
          item.id === endpoint.id
            ? endpoint
            : endpoint.role === 'primary'
              ? { ...item, role: 'validator' as const }
              : item,
        ),
      };
      return saveListenerSet(
        app,
        reply,
        repository,
        listeners,
        [...listeners.values()].map((item) =>
          item.id === next.id ? next : item,
        ),
      );
    },
  );
  app.delete<{ Params: { id: string; endpointId: string } }>(
    '/api/listeners/:id/endpoints/:endpointId',
    async (request, reply) => {
      const current = listeners.get(request.params.id);
      if (!current)
        return reply.code(404).send({ error: 'Listener not found' });
      const next = {
        ...current,
        endpoints: current.endpoints.filter(
          (item) => item.id !== request.params.endpointId,
        ),
      };
      if (next.endpoints.length === current.endpoints.length) {
        return reply.code(404).send({ error: 'Endpoint not found' });
      }
      return saveListenerSet(
        app,
        reply,
        repository,
        listeners,
        [...listeners.values()].map((item) =>
          item.id === next.id ? next : item,
        ),
      );
    },
  );

  app.post<{ Params: { id: string; endpointId: string } }>(
    '/api/listeners/:id/endpoints/:endpointId/test',
    async (request, reply) => {
      const listener = listeners.get(request.params.id);
      const endpoint = listener?.endpoints.find(
        (item) => item.id === request.params.endpointId,
      );
      if (!listener || !endpoint) {
        return reply
          .code(404)
          .send({ error: 'Listener or endpoint not found' });
      }
      const handler = blockchainHandlers.get(listener.blockchain);
      if (!handler) {
        return reply
          .code(503)
          .send({ error: 'Blockchain handler unavailable' });
      }
      const result = await testEndpoint(endpoint, config, handler);
      enqueueMonitoring(() =>
        repository.recordProviderHealth(
          endpoint.id,
          listener.id,
          result.latencyMs ?? null,
          result.error ?? null,
        ),
      );
      return result;
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/listeners/:id/health',
    async (request, reply) => {
      if (!listeners.has(request.params.id)) {
        return reply.code(404).send({ error: 'Listener not found' });
      }
      return repository.getProviderHealth(request.params.id);
    },
  );
  app.get<{ Params: { id: string } }>(
    '/api/listeners/:id/monitoring',
    async (request, reply) => {
      if (!listeners.has(request.params.id)) {
        return reply.code(404).send({ error: 'Listener not found' });
      }
      const history = repository.getHistory(request.params.id, 100);
      return {
        history,
        statistics: historyStatistics(history),
        droppedMonitoringEvents,
      };
    },
  );

  app.get('/api/listeners/export', async () => ({
    version: 1,
    listeners: [...listeners.values()].map(stripCredentials),
  }));
  app.post('/api/listeners/import', async (request, reply) => {
    const value = parseBody(request) as Partial<ConfigurationExport>;
    if (value.version !== 1 || !Array.isArray(value.listeners)) {
      return reply.code(400).send({ error: 'Invalid configuration export' });
    }
    const imported = value.listeners.map((item) => {
      const listener = normalizeListener(item, true);
      return {
        ...listener,
        endpoints: listener.endpoints.map((endpoint) => ({
          ...endpoint,
          authentication: undefined,
        })),
      };
    });
    return saveListenerSet(app, reply, repository, listeners, imported);
  });

  app.post<{ Params: { listenerSlug: string } }>(
    '/rpc/:listenerSlug',
    async (request, reply) => {
      const listener = [...listeners.values()].find(
        (item) => item.slug === request.params.listenerSlug,
      );
      if (!listener || !listener.enabled) {
        return reply
          .code(404)
          .type('application/json')
          .send(
            jsonRpcError(null, -32004, 'RPC listener not found or disabled'),
          );
      }
      const snapshot = cloneListener(listener);
      const handler = blockchainHandlers.get(snapshot.blockchain);
      if (!handler) {
        return reply
          .code(503)
          .type('application/json')
          .send(
            jsonRpcError(
              null,
              -32005,
              `Blockchain handler "${snapshot.blockchain}" unavailable`,
            ),
          );
      }
      let rpcRequest: JsonRpcRequest;
      try {
        rpcRequest = handler.validateRequest(
          typeof request.body === 'string'
            ? request.body
            : JSON.stringify(request.body),
        );
      } catch (error) {
        if (error instanceof JsonRpcError) {
          return reply
            .code(200)
            .type('application/json')
            .send(
              handler.createErrorResponse(
                error.id,
                error.code,
                error.message,
                error.data,
              ),
            );
        }
        throw error;
      }

      const endpoints = snapshot.endpoints.filter(
        (endpoint) => endpoint.enabled,
      );
      const started = performance.now();
      const deadlines = new Map(
        endpoints.map((endpoint) => [
          endpoint.id,
          Date.now() + snapshot.timeoutMs,
        ]),
      );
      const outcomes = await Promise.all(
        endpoints.map(async (endpoint): Promise<ProviderOutcome> => {
          try {
            return await semaphore.run(
              () =>
                callProvider(
                  endpoint,
                  rpcRequest,
                  handler,
                  Math.max(
                    1,
                    (deadlines.get(endpoint.id) ?? Date.now()) - Date.now(),
                  ),
                  config,
                ),
              snapshot.timeoutMs,
            );
          } catch (error) {
            const message = errorMessage(error);
            return {
              endpoint,
              error: message,
              timedOut: message.toLowerCase().includes('timed out'),
            };
          }
        }),
      );
      for (const outcome of outcomes) {
        enqueueMonitoring(() =>
          repository.recordProviderHealth(
            outcome.endpoint.id,
            snapshot.id,
            outcome.latencyMs ?? null,
            outcome.error ?? null,
          ),
        );
      }
      const primary = outcomes.find(
        (outcome) => outcome.endpoint.role === 'primary',
      );
      const valid = outcomes.filter(
        (outcome): outcome is ProviderOutcome & { response: JsonRpcResponse } =>
          outcome.response !== undefined,
      );
      const decision = verifyQuorum(
        valid.map((outcome) => ({
          endpointId: outcome.endpoint.id,
          role: outcome.endpoint.role,
          value: outcome.response,
        })),
        snapshot.quorum,
        (left, right) =>
          canonicalJson(
            JSON.stringify(left),
            handler.normalizationRules(rpcRequest),
          ) ===
          canonicalJson(
            JSON.stringify(right),
            handler.normalizationRules(rpcRequest),
          ),
      );
      const success = Boolean(
        primary?.response &&
        decision.accepted &&
        decision.primary === primary.response,
      );
      const historyRecord: Omit<VerificationRecord, 'id'> = {
        listenerId: snapshot.id,
        timestamp: new Date().toISOString(),
        success,
        agreeingProviders: decision.agreeingProviders,
        totalProviders: endpoints.length,
        durationMs: performance.now() - started,
        timedOutProviders: outcomes.filter((outcome) => outcome.timedOut)
          .length,
        disagreements: outcomes.filter(
          (outcome) =>
            outcome.response !== undefined &&
            primary?.response !== undefined &&
            !jsonResponsesEqual(
              outcome.response,
              primary.response,
              handler,
              rpcRequest,
            ),
        ).length,
      };
      enqueueMonitoring(() => repository.recordVerification(historyRecord));
      if (Date.now() - lastHistoryPrune > 60 * 60 * 1000) {
        lastHistoryPrune = Date.now();
        enqueueMonitoring(() =>
          repository.pruneHistory(config.monitoringRetention),
        );
      }

      if (!success || !primary?.body) {
        return reply
          .code(200)
          .type('application/json')
          .send(
            handler.createErrorResponse(
              rpcRequest.id,
              -32001,
              'Quorum verification failed',
              {
                required: snapshot.quorum,
                agreeing: decision.agreeingProviders,
                primaryAvailable: Boolean(primary?.response),
              },
            ),
          );
      }
      return reply.type('application/json').send(primary.body);
    },
  );

  if (options.dashboardPath) {
    app.register(fastifyStatic, { root: options.dashboardPath });
    app.setNotFoundHandler((request, reply) => {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      const acceptsHtml = request.headers.accept?.includes('text/html');
      if (
        (request.method === 'GET' || request.method === 'HEAD') &&
        acceptsHtml &&
        pathname !== '/api' &&
        !pathname.startsWith('/api/') &&
        !pathname.startsWith('/rpc/') &&
        !extname(pathname)
      ) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not Found' });
    });
  }

  app.addHook('onClose', async () => {
    while (monitoringQueue.length) {
      const persist = monitoringQueue.shift();
      if (!persist) continue;
      try {
        persist();
      } catch (error) {
        app.log.error({ err: error }, 'Unable to persist monitoring record');
      }
    }
    if (!options.repository) repository.close();
  });
  return app;
}

async function callProvider(
  endpoint: UpstreamEndpoint,
  request: JsonRpcRequest,
  handler: BlockchainRpcHandler,
  timeoutMs: number,
  config: GatewayConfig,
): Promise<ProviderOutcome> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(new Error('Upstream request timed out')),
    timeoutMs,
  );
  try {
    const result = await postUpstream(endpoint, JSON.stringify(request), {
      timeoutMs,
      maxResponseBytes: config.maxResponseBytes,
      allowPrivate: config.managementApi.allowPrivateUpstreams,
      signal: controller.signal,
    });
    const response = handler.validateResponse(result.body, request);
    return {
      endpoint,
      response,
      body: result.body,
      latencyMs: result.latencyMs,
      timedOut: false,
    };
  } catch (error) {
    const message = controller.signal.aborted
      ? 'Upstream request timed out'
      : errorMessage(error);
    return {
      endpoint,
      error: message,
      timedOut: message.toLowerCase().includes('timed out'),
    };
  } finally {
    clearTimeout(timeout);
  }
}

function jsonResponsesEqual(
  left: JsonRpcResponse,
  right: JsonRpcResponse,
  handler: BlockchainRpcHandler,
  request: JsonRpcRequest,
): boolean {
  return (
    canonicalJson(JSON.stringify(left), handler.normalizationRules(request)) ===
    canonicalJson(JSON.stringify(right), handler.normalizationRules(request))
  );
}

function jsonRpcError(
  id: unknown,
  code: number,
  message: string,
  data?: unknown,
): string {
  return JSON.stringify({
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message, ...(data === undefined ? {} : { data }) },
  });
}

function parseBody(request: FastifyRequest): unknown {
  if (typeof request.body !== 'string') {
    throw new BadRequestError('Request body must be valid JSON');
  }
  try {
    return parseStrictJson(request.body);
  } catch (error) {
    throw new BadRequestError(
      `Request body must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function normalizeListener(
  value: unknown,
  allowIncomplete: boolean,
): RpcListener {
  if (!isRecord(value))
    throw new BadRequestError('Listener must be a JSON object');
  if (typeof value.enabled !== 'boolean') {
    throw new BadRequestError('Listener enabled must be a boolean');
  }
  const listener: RpcListener = {
    id: typeof value.id === 'string' ? value.id : randomUUID(),
    slug: requiredString(value.slug, 'slug'),
    name: requiredString(value.name, 'name'),
    blockchain:
      value.blockchain === 'bsc' ||
      (value.blockchain === undefined &&
        value.nodeType === 'evm' &&
        value.network === 'bsc')
        ? 'bsc'
        : (value.blockchain as RpcListener['blockchain']),
    enabled: value.enabled,
    quorum: value.quorum as number,
    timeoutMs: value.timeoutMs as number,
    endpoints: Array.isArray(value.endpoints)
      ? value.endpoints.map((endpoint) =>
          normalizeEndpoint(
            endpoint,
            allowIncomplete && value.enabled === false,
          ),
        )
      : [],
  };
  if (!listener.id || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(listener.slug)) {
    throw new BadRequestError('Listener ID or slug is invalid');
  }
  if (!listener.blockchain || !blockchainHandlers.get(listener.blockchain)) {
    throw new BadRequestError('Unsupported blockchain');
  }
  if (
    !Number.isSafeInteger(listener.quorum) ||
    listener.quorum < 1 ||
    !Number.isSafeInteger(listener.timeoutMs) ||
    listener.timeoutMs < 100 ||
    listener.timeoutMs > 120000
  ) {
    throw new BadRequestError('Quorum or request timeout is invalid');
  }
  const ids = new Set<string>();
  const urls = new Set<string>();
  for (const endpoint of listener.endpoints) {
    if (ids.has(endpoint.id))
      throw new BadRequestError('Duplicate endpoint ID');
    ids.add(endpoint.id);
    if (
      !endpoint.url &&
      allowIncomplete &&
      !listener.enabled &&
      !endpoint.enabled
    ) {
      continue;
    }
    let normalizedUrl: string;
    try {
      normalizedUrl = validateEndpointUrl(endpoint.url).href;
    } catch (error) {
      throw new BadRequestError(errorMessage(error));
    }
    if (urls.has(normalizedUrl)) {
      throw new BadRequestError('Duplicate endpoint URL');
    }
    urls.add(normalizedUrl);
  }
  if (listener.enabled) {
    const enabled = listener.endpoints.filter((endpoint) => endpoint.enabled);
    const primaryCount = enabled.filter(
      (endpoint) => endpoint.role === 'primary',
    ).length;
    if (primaryCount !== 1) {
      throw new BadRequestError(
        'An active listener requires exactly one enabled primary endpoint',
      );
    }
    if (listener.quorum > enabled.length) {
      throw new BadRequestError(
        'Quorum cannot exceed the number of enabled endpoints',
      );
    }
  }
  return listener;
}

function normalizeEndpoint(
  value: unknown,
  allowIncomplete = false,
): UpstreamEndpoint {
  if (!isRecord(value))
    throw new BadRequestError('Endpoint must be a JSON object');
  if (
    typeof value.name !== 'string' ||
    typeof value.url !== 'string' ||
    typeof value.enabled !== 'boolean' ||
    !['primary', 'validator'].includes(String(value.role))
  ) {
    throw new BadRequestError('Endpoint fields are invalid');
  }
  const endpoint: UpstreamEndpoint = {
    id: typeof value.id === 'string' ? value.id : randomUUID(),
    name: value.name,
    url: value.url,
    enabled: value.enabled,
    role: value.role as UpstreamEndpoint['role'],
  };
  if (
    !endpoint.id ||
    (!endpoint.name.trim() && !(allowIncomplete && !endpoint.enabled)) ||
    (!endpoint.url.trim() && !(allowIncomplete && !endpoint.enabled))
  ) {
    throw new BadRequestError('Endpoint ID, name and URL are required');
  }
  if (
    value.clearAuthentication !== true &&
    value.authentication !== undefined
  ) {
    if (!isRecord(value.authentication)) {
      throw new BadRequestError('Endpoint authentication is invalid');
    }
    const authentication = value.authentication;
    if (
      authentication.type === 'bearer' &&
      typeof authentication.token === 'string'
    ) {
      endpoint.authentication = {
        type: 'bearer',
        token: authentication.token,
      };
    } else if (
      authentication.type === 'basic' &&
      typeof authentication.username === 'string' &&
      typeof authentication.password === 'string'
    ) {
      endpoint.authentication = {
        type: 'basic',
        username: authentication.username,
        password: authentication.password,
      };
    } else {
      throw new BadRequestError(
        'Endpoint authentication credentials are incomplete',
      );
    }
  }
  return endpoint;
}

async function saveListenerSet(
  app: FastifyInstance,
  reply: FastifyReply,
  repository: GatewayRepository,
  listeners: Map<string, RpcListener>,
  nextListeners: RpcListener[],
  statusCode = 200,
): Promise<unknown> {
  try {
    validateListenerSet(nextListeners);
  } catch (error) {
    app.log.warn({ err: error }, 'Listener configuration was rejected');
    return reply.code(400).send({ error: errorMessage(error) });
  }
  repository.saveListeners(nextListeners);
  listeners.clear();
  for (const listener of nextListeners) {
    listeners.set(listener.id, cloneListener(listener));
  }
  if (statusCode === 204) return reply.code(204).send();
  return reply
    .code(statusCode)
    .send(
      nextListeners.map((listener) => listenerForApi(listener, repository)),
    );
}

function validateListenerSet(listeners: RpcListener[]): void {
  const ids = new Set<string>();
  const slugs = new Set<string>();
  for (const listener of listeners) {
    const normalized = normalizeListener(listener, true);
    if (ids.has(normalized.id))
      throw new BadRequestError('Duplicate listener ID');
    if (slugs.has(normalized.slug))
      throw new BadRequestError('Duplicate listener slug');
    ids.add(normalized.id);
    slugs.add(normalized.slug);
  }
}

function listenerForApi(
  listener: RpcListener,
  repository: GatewayRepository,
): Record<string, unknown> {
  const history = repository.getHistory(listener.id, 1000);
  const healthyEndpointIds = new Set(
    repository
      .getProviderHealth(listener.id)
      .filter((health) => health.lastSuccessAt && !health.lastError)
      .map((health) => health.endpointId),
  );
  return {
    ...stripCredentials(listener),
    providerAvailability: listener.endpoints.filter(
      (endpoint) => endpoint.enabled && healthyEndpointIds.has(endpoint.id),
    ).length,
    successfulVerifications: history.filter((record) => record.success).length,
    failedVerifications: history.filter((record) => !record.success).length,
  };
}

function stripCredentials<T extends RpcListener>(listener: T): RpcListener {
  return {
    ...listener,
    endpoints: listener.endpoints.map(({ authentication, ...endpoint }) => ({
      ...endpoint,
      ...(authentication
        ? {
            authenticationConfigured: true,
            authenticationType: authentication.type,
          }
        : {}),
    })),
  };
}

function withPreservedCredentials(
  value: unknown,
  existing: RpcListener,
): unknown {
  if (!isRecord(value) || !Array.isArray(value.endpoints)) return value;
  return {
    ...value,
    endpoints: value.endpoints.map((endpoint) =>
      isRecord(endpoint)
        ? withPreservedEndpointCredentials(endpoint, existing.endpoints)
        : endpoint,
    ),
  };
}

function withPreservedEndpointCredentials(
  value: unknown,
  existing: UpstreamEndpoint[],
): unknown {
  if (!isRecord(value) || value.authentication || value.clearAuthentication) {
    return value;
  }
  const prior = existing.find((endpoint) => endpoint.id === value.id);
  return prior?.authentication
    ? { ...value, authentication: prior.authentication }
    : value;
}

function cloneListener(listener: RpcListener): RpcListener {
  return structuredClone(listener);
}

function historyStatistics(history: VerificationRecord[]) {
  const successfulVerifications = history.filter(
    (record) => record.success,
  ).length;
  const failedVerifications = history.length - successfulVerifications;
  const latencies = history.map((record) => record.durationMs);
  return {
    successfulVerifications,
    failedVerifications,
    disagreements: history.reduce(
      (sum, record) => sum + record.disagreements,
      0,
    ),
    timeouts: history.reduce(
      (sum, record) => sum + record.timedOutProviders,
      0,
    ),
    averageLatencyMs: latencies.length
      ? latencies.reduce((sum, latency) => sum + latency, 0) / latencies.length
      : null,
  };
}

async function testEndpoint(
  endpoint: UpstreamEndpoint,
  config: GatewayConfig,
  handler: BlockchainRpcHandler,
): Promise<EndpointTestResult> {
  const request: JsonRpcRequest = {
    jsonrpc: '2.0',
    method: 'web3_clientVersion',
    id: 1,
  };
  try {
    const result = await postUpstream(endpoint, JSON.stringify(request), {
      timeoutMs: 10000,
      maxResponseBytes: config.maxResponseBytes,
      allowPrivate: config.managementApi.allowPrivateUpstreams,
    });
    handler.validateResponse(result.body, request);
    return {
      endpointId: endpoint.id,
      success: true,
      latencyMs: result.latencyMs,
    };
  } catch (error) {
    return {
      endpointId: endpoint.id,
      success: false,
      error: errorMessage(error),
    };
  }
}

function requiredString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new BadRequestError(`${name} is required`);
  }
  return value.trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
