
import {
  ChainType,
  EventService,
  EventType,
  hotWalletAddress,
  ProcessEventService
} from '@ergo-tools/service';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { loadToolDescription } from './tool-description.js';
import { handleBackgroundToolError, toolError } from './tool-error.js';

export class ChainPerfStatsTool {
  private chainPerf: Record<ChainType, { chart: number }> | null = null;
  ready: boolean = false;

  constructor(
    private eventService: EventService,
    private processEventService: ProcessEventService
  ) {
    this.eventService.subscribeToEvent(
      EventType.ChainPerfChartChanged,
      (data: Record<ChainType, { chart: number }>) => {
        this.chainPerf = data;
      },
    );

    this.eventService.subscribeToEvent(
      EventType.EndFullDownload,
      async (data: string) => {
        if (data === hotWalletAddress) {
          this.ready = true;
        }
      }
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

    this.ready = false;

    setImmediate(() => {
      void this.processEventService
        .processEvent({
          data: null,
          type: EventType.ChainPerformanceRequested
        })
        .catch((error) => handleBackgroundToolError('ChainPerfStatsTool', error));
    });

    const deadline = Date.now() + 10_000;
    while (!this.ready && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    if (!this.ready) {
      return toolError('Chain performance stats were not available after 10 seconds.');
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
