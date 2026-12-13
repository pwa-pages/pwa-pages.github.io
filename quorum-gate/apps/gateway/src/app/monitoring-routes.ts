import type { PerformanceFilter } from '@quorum-gate/shared-types';

import { historyStatistics } from './listener-config';
import type { ManagementRouteContext } from './management-routes';

export function registerMonitoringRoutes(ctx: ManagementRouteContext): void {
  const { app, repository, listeners, monitoring, performanceMonitor } = ctx;

  app.delete('/api/monitoring', async (_request, reply) => {
    let releaseBarrier: () => void = () => undefined;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    if (!monitoring.enqueueBarrier(releaseBarrier)) {
      return reply.code(503).send({
        error: 'Monitoring queue is full; retry clearing history',
      });
    }
    await barrier;
    performanceMonitor.clear();
    const deleted = await repository.clearMonitoring();
    return { deleted };
  });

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
        droppedMonitoringEvents: monitoring.droppedCount,
      };
    },
  );
  app.get<{
    Params: { id: string };
    Querystring: Record<string, string | undefined>;
  }>('/api/listeners/:id/performance', async (request, reply) => {
    if (!listeners.has(request.params.id)) {
      return reply.code(404).send({ error: 'Listener not found' });
    }
    const query = request.query;
    if (
      query.granularity !== undefined &&
      query.granularity !== 'recent' &&
      query.granularity !== 'hourly' &&
      query.granularity !== 'daily'
    ) {
      return reply.code(400).send({ error: 'Invalid performance granularity' });
    }
    const sinceValue = query.since ? Number(query.since) : undefined;
    const quorumValue = query.quorum ? Number(query.quorum) : undefined;
    const filter: PerformanceFilter = {
      listenerId: request.params.id,
      ...(query.method ? { method: query.method } : {}),
      ...(query.provider ? { providerId: query.provider } : {}),
      ...(query.strategy ? { consensusStrategy: query.strategy } : {}),
      ...(quorumValue !== undefined && Number.isFinite(quorumValue)
        ? { quorum: quorumValue }
        : {}),
      ...(query.revision ? { configurationRevision: query.revision } : {}),
      ...(query.outcome === 'success' ||
      query.outcome === 'failed' ||
      query.outcome === 'rejected'
        ? { outcome: query.outcome }
        : {}),
      ...(sinceValue !== undefined && Number.isFinite(sinceValue)
        ? { since: sinceValue }
        : {}),
    };
    if (query.granularity === 'hourly' || query.granularity === 'daily') {
      return repository.getPersistentPerformance(
        query.granularity,
        filter,
        ctx.metrics(),
        monitoring.droppedCount,
      );
    }
    return performanceMonitor.aggregate(filter, ctx.metrics(), monitoring.droppedCount);
  });
  app.get<{ Params: { id: string; recordId: string } }>(
    '/api/listeners/:id/history/:recordId/diagnostics',
    async (request, reply) => {
      const id = Number(request.params.recordId);
      if (
        !listeners.has(request.params.id) ||
        !Number.isSafeInteger(id) ||
        id < 1
      ) {
        return reply.code(404).send({ error: 'History record not found' });
      }
      const diagnostics = repository.getDiagnostics(request.params.id, id);
      if (diagnostics === undefined) {
        return reply.code(404).send({ error: 'History record not found' });
      }
      return {
        diagnostics,
        status: repository.getDiagnosticsStatus(request.params.id, id),
      };
    },
  );
  app.get<{ Params: { id: string }; Querystring: { before?: string } }>(
    '/api/listeners/:id/diagnostics',
    async (request, reply) => {
      if (!listeners.has(request.params.id)) {
        return reply.code(404).send({ error: 'Listener not found' });
      }
      const before = request.query.before === undefined
        ? Number.MAX_SAFE_INTEGER
        : Number(request.query.before);
      if (!Number.isSafeInteger(before) || before < 1) {
        return reply.code(400).send({ error: 'before must be a positive integer' });
      }
      return repository.listFailureDiagnostics(request.params.id, before);
    },
  );
}
