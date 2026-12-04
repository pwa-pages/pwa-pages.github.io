import {
  EventService,
  EventType,
  PermitInfo,
} from '@ergo-tools/service';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { loadToolDescription } from './tool-description.js';
import { handleToolError, toolError } from './tool-error.js';

export class GetMyWatcherStatsTool {
  private permits: PermitInfo[] | null = null;

  constructor(eventService: EventService) {
    eventService.subscribeToEvent<PermitInfo[]>(
      EventType.PermitsChanged,
      (data) => {
        if (Array.isArray(data)) this.permits = data;
      },
    );
  }

  register(server: McpServer): void {
    server.registerTool(
      'get_my_watcher_stats',
      {
        description: loadToolDescription('get-my-watcher-stats.md'),
        inputSchema: z.object({
          addresses: z.array(z.string().trim().min(1)).min(1)
            .describe('Watcher addresses to retrieve permits for'),
        }),
      },
      this.handle.bind(this),
    );
  }

  private async handle({ addresses }: { addresses: string[] }) {
    const permits = this.permits;
    if (permits === null) {
      return toolError('Watcher permits are not available yet.');
    }

    try {
      const requestedSet = new Set(addresses);
      const selected = permits.filter((permit) => requestedSet.has(permit.address)).map(
        ({ address, chainType, permitCount, activePermitCount }) => ({
          address,
          chainType,
          permitCount,
          activePermitCount,
        }),
      );

      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify(selected),
        }],
        structuredContent: { permits: selected },
      };
    } catch (error) {
      return this.handleError(error);
    }
  }

  private handleError(error: unknown) {
    return handleToolError(
      'GetMyWatcherStatsTool', 'Failed to retrieve watcher permits', error,
    );
  }
}