import {
  Event,
  EventService,
  EventType,
} from '@ergo-tools/service';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { loadToolDescription } from './tool-description.js';
import { handleToolError, toolError } from './tool-error.js';

const eventsInputSchema = z.object({
  sortBy: z.enum(['amount', 'amountUSD', 'amountEUR', 'bridgeFee', 'networkFee', 'date'])
    .optional().describe('Field to sort by; omit to preserve snapshot order'),
  sortOrder: z.enum(['asc', 'desc']).optional()
    .describe('Sort direction (default: asc); requires sortBy'),
  offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional()
    .describe('Number of events to skip (default: 0)'),
  limit: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional()
    .describe('Maximum number of events to return; omit for all remaining events'),
});

type EventsInput = z.infer<typeof eventsInputSchema>;

function sortValue(event: Event, field: NonNullable<EventsInput['sortBy']>): number | null {
  const value = event[field];
  if (value === null && field !== 'date') return null;
  if (field === 'date') {
    const timestamp = value instanceof Date
      ? value.getTime()
      : typeof value === 'string' ? Date.parse(value) : NaN;
    if (Number.isFinite(timestamp)) return timestamp;
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  throw new Error(`Event ${event.id} has an invalid ${field}`);
}

export class GetEventsTool {
  private events: Event[] | null = null;

  constructor(eventService: EventService) {
    eventService.subscribeToEvent<Event[]>(
      EventType.EventsChanged,
      (data) => {
        if (Array.isArray(data)) this.events = data;
      },
    );
  }

  register(server: McpServer): void {
    server.registerTool(
      'get_events',
      {
        description: loadToolDescription('get-events.md'),
        inputSchema: eventsInputSchema,
      },
      this.handle.bind(this),
    );
  }

  private async handle({ sortBy, sortOrder, offset, limit }: EventsInput) {
    if (sortOrder && !sortBy) {
      return toolError('sortOrder requires sortBy.');
    }

    const events = this.events;
    if (events === null) {
      return toolError('Events are not available yet.');
    }

    try {
      let selectedEvents = events;
      if (sortBy) {
        const direction = sortOrder === 'desc' ? -1 : 1;
        selectedEvents = events
          .map((event) => ({ event, value: sortValue(event, sortBy) }))
          .sort((a, b) => {
            if (a.value === null) return b.value === null ? 0 : 1;
            if (b.value === null) return -1;
            return direction * (a.value < b.value ? -1 : a.value > b.value ? 1 : 0);
          })
          .map(({ event }) => event);
      }

      const start = offset ?? 0;
      const paging = offset !== undefined || limit !== undefined;
      const page = paging
        ? selectedEvents.slice(start, limit === undefined ? undefined : start + limit)
        : selectedEvents;
      const returnedEvents = page.map(({
        id,
        sourceAddress,
        destinationAddress,
        sourceTokenId,
        destinationTokenId,
        ...event
      }) => event);
      const result = paging
        ? {
          events: returnedEvents,
          pagination: {
            total: events.length,
            offset: start,
            limit: limit ?? null,
            hasMore: start + page.length < events.length,
          },
        }
        : { events: returnedEvents };

      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result) }],
        structuredContent: result,
      };
    } catch (error) {
      return this.handleError(error);
    }
  }

  private handleError(error: unknown) {
    return handleToolError('GetEventsTool', 'Failed to retrieve events', error);
  }
}
