import { extname } from 'node:path';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { BscRpcHandler } from '@quorum-gate/blockchain-bsc';
import { BlockchainHandlerRegistry } from '@quorum-gate/blockchain';
import type { RpcListener } from '@quorum-gate/shared-types';
import { DEFAULT_CONFIG, type GatewayConfig } from './config';
import { GatewayRepository } from './repository';
import { UpstreamSemaphore } from './upstream-semaphore';
import { MonitoringQueue } from './monitoring';
import { BadRequestError } from './errors';
import { freezeListener, normalizeListener } from './listener-config';
import { registerManagementRoutes } from './management-routes';
import { registerRpcRoute } from './rpc-routes';

export interface CreateAppOptions {
  dashboardPath?: string;
  config?: Partial<GatewayConfig>;
  repository?: GatewayRepository;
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
  const blockchainHandlers = new BlockchainHandlerRegistry();
  blockchainHandlers.register(new BscRpcHandler());

  const listeners = new Map<string, RpcListener>(
    repository
      .listListeners()
      .map((listener) =>
        normalizeListener(listener, true, true, false, blockchainHandlers),
      )
      .map((listener) => ({
        ...listener,
        diagnosticResponses:
          listener.diagnosticResponses ?? config.diagnosticResponses,
      }))
      .map(freezeListener)
      .map((listener) => [listener.id, listener]),
  );

  const app = Fastify({
    logger: { level: config.logLevel },
    bodyLimit: config.maxRequestBytes,
  });
  const semaphore = new UpstreamSemaphore(
    config.maxConcurrentUpstreamRequests,
    config.maxConcurrentUpstreamRequests * 4,
  );
  const monitoring = new MonitoringQueue(config.monitoringQueueSize, app.log);

  const eventLoopDelay = monitorEventLoopDelay({ resolution: 20 });
  eventLoopDelay.enable();
  const eventLoopStart = performance.eventLoopUtilization();
  let httpRequestCount = 0;
  let httpRequestDurationTotalMs = 0;
  let httpRequestDurationMaxMs = 0;

  app.setErrorHandler((error, request, reply) => {
    app.log.warn({ err: error }, 'Request rejected');
    const candidateStatus =
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      typeof error.statusCode === 'number'
        ? error.statusCode
        : undefined;
    let statusCode = 500;

    if (
      candidateStatus !== undefined &&
      candidateStatus >= 400 &&
      candidateStatus < 600
    ) {
      statusCode = candidateStatus;
    } else if (error instanceof BadRequestError) {
      statusCode = 400;
    }
    const slug = /^\/rpc\/([^/?]+)(?:\?|$)/.exec(request.url)?.[1];
    const listener =
      slug && [...listeners.values()].find((item) => item.slug === slug);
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
    let errorMessage = 'Request rejected';

    if (statusCode === 413) {
      errorMessage = 'Request body exceeds size limit';
    } else if (statusCode >= 500) {
      errorMessage = 'Internal Server Error';
    } else if (error instanceof Error) {
      errorMessage = error.message;
    }

    return reply.code(statusCode).send({ error: errorMessage });
  });

  app.addHook('onResponse', async (request, reply) => {
    if (!request.url.startsWith('/rpc/')) {
      return;
    }
    const duration = reply.elapsedTime;
    httpRequestCount++;
    httpRequestDurationTotalMs += duration;
    httpRequestDurationMaxMs = Math.max(httpRequestDurationMaxMs, duration);
  });
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (_request, body, done) => done(null, body),
  );

  const pruneHistory = () => {
    monitoring.enqueue(() => {
      repository.pruneDiagnostics(
        config.diagnosticRetentionDays,
        config.diagnosticMaxRecords,
      );
      repository.pruneHistory(config.monitoringRetention);
    });
  };
  pruneHistory();
  const pruneTimer = setInterval(pruneHistory, 60 * 60 * 1000);
  pruneTimer.unref();

  const metrics = () => {
    const utilization = performance.eventLoopUtilization(eventLoopStart);
    return {
      eventLoop: {
        utilization: utilization.utilization,
        delayMeanMs: eventLoopDelay.count ? eventLoopDelay.mean / 1e6 : null,
        delayMaxMs: eventLoopDelay.count ? eventLoopDelay.max / 1e6 : null,
        delayP99Ms: eventLoopDelay.count
          ? eventLoopDelay.percentile(99) / 1e6
          : null,
        delaySamples: eventLoopDelay.count,
      },
      rpcHttpRequests: {
        count: httpRequestCount,
        averageDurationMs: httpRequestCount
          ? httpRequestDurationTotalMs / httpRequestCount
          : null,
        maxDurationMs: httpRequestCount ? httpRequestDurationMaxMs : null,
      },
      monitoring: {
        queued: monitoring.length,
        dropped: monitoring.droppedCount,
      },
      upstream: semaphore.metrics(),
    };
  };

  registerManagementRoutes({
    app,
    config,
    repository,
    listeners,
    blockchainHandlers,
    semaphore,
    monitoring,
    metrics,
  });
  registerRpcRoute({
    app,
    config,
    repository,
    listeners,
    blockchainHandlers,
    semaphore,
    monitoring,
  });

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
    clearInterval(pruneTimer);
    eventLoopDelay.disable();
    monitoring.flushRemaining();
    if (!options.repository) {
      repository.close();
    }
  });
  return app;
}
