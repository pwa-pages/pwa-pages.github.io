#!/usr/bin/env node

import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { ServiceProfile } from '@ergo-tools/service';
import pino from 'pino';

import {
  CreateProcessEventService,
  EventPayload,
  EventSender,
  EventService,
  EventType,
  getActiveChainTypes,
  UrlAction,
  UrlConfig
} from '@ergo-tools/service';

import {
  McpServer,
  createMcpHandler
} from '@modelcontextprotocol/server';

// Use the stdio transport import supported by your SDK version
import { StdioServerTransport } from
  '@modelcontextprotocol/sdk/server/stdio.js';

import { FileStorageService } from './file.storage.service.js';
import { GetWatchersStatsTool } from './get-watchers-stats.tool.js';
import { ChainPerfStatsTool } from './get-chain-perf.tool.js';
import { GetAddressStatisticsTool } from './get-address-statistics.tool.js';
import { GetMyWatcherStatsTool } from './get-my-watcher-stats.tool.js';
import { GetWatcherPerformanceTool } from './get-watcher-performance.tool.js';
import { GetEventsTool } from './get-events.tool.js';

const logger = pino(
  { level: 'debug', name: 'rosen-mcp' },
  pino.destination({
    dest: process.env.MCP_LOG_LOCATION ||
      (process.env.MCP_TRANSPORT === 'stdio' ? '/tmp/rosen-mcp.log' : 1),
    sync: true
  })
);

function redirectLogsToPino(): void {
  console.log = (...args: unknown[]) => {
    logger.info({ args }, 'console.log');
  };

  console.info = (...args: unknown[]) => {
    logger.info({ args }, 'console.info');
  };

  console.debug = (...args: unknown[]) => {
    logger.debug({ args }, 'console.debug');
  };
}

class DirectEventSender implements EventSender {
  constructor(private eventService: EventService) { }

  async sendEvent<T>(event: EventPayload<T>): Promise<void> {
    await this.eventService.sendEventWithData(
      event.type as EventType,
      event.data ?? ''
    );
  }
}

// Redirect logs before initializing shared services
if (process.env.MCP_TRANSPORT === 'stdio') {
  redirectLogsToPino();
}

// Shared services
const eventService = new EventService();
const storageService = new FileStorageService();
process.once('exit', () => storageService.close());

export type UrlConfigs = Record<UrlAction, UrlConfig[]>;

const nodeUrlConfigs: UrlConfig[] = [{
  isNode: true,
  url: process.env.WATCHERSTATS_MCP_NODE_URL ??
    'http://192.168.178.227:9054'
}];

// The service expects a named config for each data source. All sources use
// the same configured node endpoints in this deployment.
const urlConfigs: UrlConfigs = {
  [UrlAction.StatisticsTransactions]: nodeUrlConfigs,
  [UrlAction.ChainPerformanceTransactions]: nodeUrlConfigs,
  [UrlAction.WatchersBalance]: nodeUrlConfigs,
  [UrlAction.PermitTransactions]: nodeUrlConfigs,
  [UrlAction.PermitTriggerTransactions]: nodeUrlConfigs,
  [UrlAction.PermitBulkTransactions]: nodeUrlConfigs
};

const processEventService = CreateProcessEventService(
  new DirectEventSender(eventService),
  storageService,
  ServiceProfile.MCP,
  urlConfigs
);

const getWatchersStatsTool =
  new GetWatchersStatsTool(eventService);

const getChainPerfTool =
  new ChainPerfStatsTool(eventService);

const getAddressPerformanceTool =
  new GetAddressStatisticsTool(eventService);

const getMyWatcherStatsTool =
  new GetMyWatcherStatsTool(eventService);

const getWatcherPerformanceTool =
  new GetWatcherPerformanceTool(eventService);

const getEventsTool =
  new GetEventsTool(eventService);

function createRosenMcpServer(): McpServer {
  const server = new McpServer({
    name: 'rosen-mcp',
    version: '1.0.0'
  });

  getWatchersStatsTool.register(server);
  getChainPerfTool.register(server);
  getAddressPerformanceTool.register(server);
  getMyWatcherStatsTool.register(server);
  getWatcherPerformanceTool.register(server);
  getEventsTool.register(server);


  return server;
}


async function sendRequestEvents(): Promise<void> {
  const events: EventPayload<object>[] = [
    { type: EventType.AllWatchersDataRequested },
    { data: null, type: EventType.ChainPerformanceRequested },
    { data: null, type: EventType.WatcherStatsRequested },
    { data: null, type: EventType.EventsRequested }
  ];

  for (const event of events) {
    if (shuttingDown) {
      return;
    }
    await processEventService.processEvent(event);
  }
}

let sendingRequestEvents = false;
let shuttingDown = false;
let refreshInFlight: Promise<void> | undefined;
let refreshTimer: NodeJS.Timeout | undefined;
let activeServer: McpServer | undefined;
let activeTransport: StdioServerTransport | undefined;
let httpServer: ReturnType<typeof createServer> | undefined;

const shutdownTimeoutMs = (() => {
  const value = Number(process.env.MCP_SHUTDOWN_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : 10_000;
})();

async function refreshRequestEvents(): Promise<void> {
  if (sendingRequestEvents || shuttingDown) {
    return;
  }

  sendingRequestEvents = true;
  const run = sendRequestEvents();
  refreshInFlight = run.catch(() => undefined);
  try {
    await run;
  } finally {
    sendingRequestEvents = false;
  }
}

async function step(name: string, action: () => unknown): Promise<void> {
  try {
    await action();
    logger.info({ step: name }, 'shutdown step completed');
  } catch (error) {
    logger.error({ step: name, err: error }, 'shutdown step failed');
  }
}

let shutdownPromise: Promise<void> | undefined;

// Idempotent: repeated calls share the first shutdown.
function shutdown(reason: string, exitCode = 0): Promise<void> {
  if (shutdownPromise) {
    logger.info({ reason }, 'shutdown already in progress');
    return shutdownPromise;
  }

  shuttingDown = true;
  logger.info({ reason }, 'shutdown started');

  // Bounded: a stuck step cannot keep an orphaned process alive.
  const forceTimer = setTimeout(() => {
    logger.error({ reason, timeoutMs: shutdownTimeoutMs },
      'shutdown timed out, forcing exit');
    process.exit(exitCode || 1);
  }, shutdownTimeoutMs);

  shutdownPromise = (async () => {
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = undefined;
    }

    const server = httpServer;
    if (server) {
      await step('http-close', () => new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }));
    }
    if (activeServer) {
      await step('mcp-server-close', () => activeServer?.close());
    }
    if (activeTransport) {
      await step('transport-close', () => activeTransport?.close());
    }

    // Let any in-flight refresh finish (it checks nothing further once
    // storage closes) before closing SQLite.
    if (refreshInFlight) {
      // The services expose no cancellation, so only wait briefly.
      const inFlight = refreshInFlight;
      await step('refresh-drain', () => Promise.race([
        inFlight,
        new Promise<void>((resolve) =>
          setTimeout(resolve, Math.min(3_000, shutdownTimeoutMs / 2)).unref())
      ]));
    }
    await step('storage-close', () => storageService.close());

    logger.info({ reason }, 'shutdown complete');
    clearTimeout(forceTimer);
    process.exit(exitCode);
  })();

  return shutdownPromise;
}

// STDIO
async function startStdio(): Promise<void> {
  const server = createRosenMcpServer();

  const transport = new StdioServerTransport();

  activeServer = server;
  activeTransport = transport;

  // Pi exiting closes the pipe; the SDK transport does not watch for it.
  process.stdin.once('end', () => void shutdown('stdin end'));
  process.stdin.once('close', () => void shutdown('stdin close'));

  await server.connect(transport);

  // Important: never log to stdout in stdio mode
  console.error('Rosen MCP running on stdio');
}

// HTTP
function startHttp(): void {
  const handler = createMcpHandler(
    () => createRosenMcpServer()
  );

  httpServer = createServer(async (req, res) => {
    if (req.url?.split('?')[0] !== '/mcp') {
      res.writeHead(404).end();
      return;
    }

    try {
      const url = new URL(
        req.url,
        'http://localhost:3001'
      );

      const request = new Request(url, {
        method: req.method,
        headers: new Headers(
          req.headers as Record<string, string>
        ),
        body:
          req.method === 'GET' ||
            req.method === 'HEAD'
            ? undefined
            : Readable.toWeb(req) as ReadableStream,
        duplex: 'half'
      } as RequestInit);

      const response = await handler.fetch(request);

      res.writeHead(
        response.status,
        Object.fromEntries(response.headers)
      );

      if (response.body) {
        Readable.fromWeb(
          response.body as any
        ).pipe(res);
      } else {
        res.end();
      }
    } catch (error) {
      console.error(error);
      res.writeHead(500).end();
    }
  }).listen(3001);

  console.error('Rosen MCP HTTP listening on port 3001');
}

// Entry point
async function main(): Promise<void> {
  const mode = process.env.MCP_TRANSPORT === 'stdio'
    ? 'stdio'
    : 'http';

  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  // Start the transport before requesting data.
  if (mode === 'stdio') {
    await startStdio();
  } else {
    startHttp();
  }

  if (shuttingDown) {
    return;
  }

  refreshTimer = setInterval(() => {
    if (shuttingDown || processEventService.isBusy()) {
      return;
    }
    void refreshRequestEvents().catch((error) => {
      logger.warn({ err: error }, 'Failed to refresh Rosen MCP data');
    });
  }, 60_000);

  // Temporary API failures must not stop the server.
  await refreshRequestEvents().catch((error) => {
    logger.warn({ err: error }, 'Initial Rosen MCP refresh failed');
  });
}

main().catch((error) => {
  console.error('Failed to start Rosen MCP:', error);
  process.exitCode = 1;
});
