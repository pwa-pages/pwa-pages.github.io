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
    this.eventService.sendEventWithData(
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
    'http://192.168.178.227:9053'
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
  
  await processEventService.processEvent({
    type: EventType.AllWatchersDataRequested
  });
  await processEventService.processEvent({
    data: null,
    type: EventType.ChainPerformanceRequested
  });
  await processEventService.processEvent({
    data: null,
    type: EventType.WatcherStatsRequested
  });
  await processEventService.processEvent({
    data: null,
    type: EventType.EventsRequested
  });
  
}

let sendingRequestEvents = false;

async function refreshRequestEvents(): Promise<void> {
  if (sendingRequestEvents) {
    return;
  }

  sendingRequestEvents = true;
  try {
    await sendRequestEvents();
  } finally {
    sendingRequestEvents = false;
  }
}

// STDIO
async function startStdio(): Promise<void> {
  const server = createRosenMcpServer();

  const transport = new StdioServerTransport();

  await server.connect(transport);

  // Important: never log to stdout in stdio mode
  console.error('Rosen MCP running on stdio');
}

// HTTP
function startHttp(): void {
  const handler = createMcpHandler(
    () => createRosenMcpServer()
  );

  createServer(async (req, res) => {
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

  // Start the transport before requesting data.
  if (mode === 'stdio') {
    await startStdio();
  } else {
    startHttp();
  }

  await refreshRequestEvents();
  setInterval(() => {

    if (!processEventService.isBusy()) {
      void refreshRequestEvents().catch((error) => {
        console.error('Failed to refresh Rosen MCP data:', error);
      });
    }

  }, 60_000);
}

main().catch((error) => {
  console.error('Failed to start Rosen MCP:', error);
  process.exitCode = 1;
});
