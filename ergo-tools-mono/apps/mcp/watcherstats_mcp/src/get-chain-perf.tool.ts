
import {
  ChainType,
  EventService,
  EventType,
} from '@ergo-tools/service';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { loadToolDescription } from './tool-description.js';
import { toolError } from './tool-error.js';

export class ChainPerfStatsTool {
  private chainPerf: Record<ChainType, { chart: number }> | null = null;
  constructor(eventService: EventService) {
    eventService.subscribeToEvent(
      EventType.ChainPerfChartChanged,
      (data: Record<ChainType, { chart: number }>) => {
        this.chainPerf = data;
      },
    );

  }

  register(server: McpServer): void {
    server.registerTool(
      'get_chain_perf',
      {
        description: loadToolDescription('get-chain-perf.md'),
        inputSchema: z.object({})
      },
      this.handle.bind(this)
    );
  }

  private async handle() {
    const chainPerfs = this.chainPerf;

    if (chainPerfs === null) {
      return toolError('Chain performance statistics are not available yet.');
    }

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(chainPerfs)
        }
      ],
      structuredContent: chainPerfs
    };
  }
}
