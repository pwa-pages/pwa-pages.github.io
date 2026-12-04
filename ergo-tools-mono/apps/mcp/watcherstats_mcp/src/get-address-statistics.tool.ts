
import {
  EventService,
  EventType,
  Input,
} from '@ergo-tools/service';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { loadToolDescription } from './tool-description.js';
import { handleToolError, toolError } from './tool-error.js';

export class GetAddressStatisticsTool {
  inputs: Input[] | undefined;
  constructor(eventService: EventService) {

    eventService.subscribeToEvent(
      EventType.InputsChanged,
      async (data: Input[]) => {
        this.inputs = data;
      }
    );

  }

  register(server: McpServer): void {
    server.registerTool(
      'get_address_statistics',
      {
        description: loadToolDescription(
          'get-address-statistics.md'
        ),
        inputSchema: z.object({
          address: z.string().describe('Watcher address'),
          startDate: z.iso.date().optional().describe(
            'Include rewards on or after this UTC date (YYYY-MM-DD)'
          ),
          endDate: z.iso.date().optional().describe(
            'Include rewards on or before this UTC date (YYYY-MM-DD)'
          )
        })
      },
      this.handle.bind(this)
    );
  }

  private async handle({ address, startDate, endDate }: {
    address: string;
    startDate?: string;
    endDate?: string;
  }) {
    if (startDate && endDate && startDate > endDate) {
      return toolError('Start date must be on or before end date.');
    }

    const inputs = this.inputs;
    if (inputs === undefined) {
      return toolError('Address statistics are not available yet.');
    }

    try {
      const startTimestamp = startDate
        ? Date.parse(`${startDate}T00:00:00.000Z`)
        : Number.NEGATIVE_INFINITY;
      const endTimestampExclusive = endDate
        ? Date.parse(`${endDate}T00:00:00.000Z`) + 24 * 60 * 60 * 1000
        : Number.POSITIVE_INFINITY;
      const rewards = inputs
        .filter((input) => input.outputAddress === address)
        .map((input, index) => {
          if (typeof input.amount !== 'number' || !Number.isFinite(input.amount)) {
            throw new Error(`Input ${index} has an invalid amount`);
          }
          if (!(input.inputDate instanceof Date) || !Number.isFinite(input.inputDate.getTime())) {
            throw new Error(`Input ${index} has an invalid input date`);
          }

          return {
            inputDate: input.inputDate.toISOString(),
            amount: input.amount
          };
        })
        .filter(({ inputDate }) => {
          const timestamp = Date.parse(inputDate);
          return timestamp >= startTimestamp && timestamp < endTimestampExclusive;
        });
      const serialized = JSON.stringify(rewards);
      const structuredAddressStatistics = { rewards };

      console.log(
        '[GetAddressStatisticsTool] Returning statistics:',
        structuredAddressStatistics
      );

      return {
        content: [
          {
            type: 'text' as const,
            text: serialized
          }
        ],
        structuredContent: structuredAddressStatistics
      };

    } catch (error) {
      return this.handleError(error);
    }
  }

  private handleError(error: unknown) {
    return handleToolError(
      'GetAddressStatisticsTool', 'Failed to retrieve address statistics', error
    );
  }
}
