import {
  EventService,
  EventType,
  permitTriggerAddresses,
  WatchersPerformanceStats,
} from '@ergo-tools/service';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { loadToolDescription } from './tool-description.js';
import { handleToolError, toolError } from './tool-error.js';

function isPerformanceStats(data: unknown): data is WatchersPerformanceStats {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return false;
  }

  const performances = Reflect.get(data, 'watcherPerformances');
  return performances !== null &&
    typeof performances === 'object' &&
    !Array.isArray(performances);
}

export class GetWatcherPerformanceTool {
  private watcherPerformances: WatchersPerformanceStats | null = null;

  constructor(eventService: EventService) {
    eventService.subscribeToEvent<WatchersPerformanceStats>(
      EventType.ReportsChanged,
      (data) => {
        if (!isPerformanceStats(data)) return;
        this.watcherPerformances = data;
      },
    );
  }

  register(server: McpServer): void {
    server.registerTool(
      'get_watcher_performance',
      {
        description: loadToolDescription('get-watcher-performance.md'),
        inputSchema: z.object({
          chainType: z.string().trim().min(1)
            .describe('Chain type to retrieve report statistics for'),
        }),
      },
      this.handle.bind(this),
    );
  }

  private async handle({ chainType }: { chainType: string }) {
    const address = Object.entries(permitTriggerAddresses)
      .find(([supportedChain]) => supportedChain === chainType)?.[1];

    if (!address) {
      return toolError(`Reports are not available for chain type "${chainType}".`);
    }

    const stats = this.watcherPerformances;
    if (stats === null) {
      return toolError('Watcher report statistics are not available yet.');
    }

    try {
      const watcherPerformances =
        stats.watcherPerformances?.[chainType] ?? {};

      const result = {
        watcherPerformances: {
          [chainType]: watcherPerformances,
        },
      };
      const serialized = JSON.stringify(result);

      return {
        content: [{ type: 'text' as const, text: serialized }],
        structuredContent: result,
      };
    } catch (error) {
      return this.handleError(error);
    }
  }

  private handleError(error: unknown) {
    return handleToolError(
      'GetWatcherPerformanceTool',
      'Failed to retrieve watcher report statistics',
      error,
    );
  }
}
