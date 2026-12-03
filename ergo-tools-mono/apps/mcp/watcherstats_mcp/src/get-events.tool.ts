import {
  Event,
  EventService,
  EventType,
  ProcessEventService,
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

function sortValue(event: Event, field: NonNullable<EventsInput['sortBy']>): number {
  const value = event[field];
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

type ActiveRequest = {
  latestEvents: Event[] | null;
};

export class GetEventsTool {
  private readonly activeRequests = new Set<ActiveRequest>();

  constructor(
    private eventService: EventService,
    private processEventService: ProcessEventService,
    private readonly timeoutMs = 60_000,
  ) {
    this.eventService.subscribeToEvent<Event[]>(
      EventType.EventsChanged,
      (data) => {
        if (!Array.isArray(data)) return;

        for (const request of this.activeRequests) {
          request.latestEvents = data;
        }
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

    let request: ActiveRequest | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      const events = await Promise.race([
        new Promise<Event[]>((resolve, reject) => {
          request = { latestEvents: null };
          const currentRequest = request;
          this.activeRequests.add(request);

          setImmediate(() => {
            void this.processEventService.processEvent(
              { type: EventType.EventsRequested },
              { throwOnError: true },
            ).then(() => {
              if (currentRequest.latestEvents === null) {
                throw new Error('No valid events snapshot was received.');
              }
              resolve(currentRequest.latestEvents);
            }).catch(reject);
          });
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(
              'Events were not available before the request timed out.',
            ));
          }, this.timeoutMs);
        }),
      ]);

      let selectedEvents = events;
      if (sortBy) {
        const direction = sortOrder === 'desc' ? -1 : 1;
        selectedEvents = events
          .map((event) => ({ event, value: sortValue(event, sortBy) }))
          .sort((a, b) => direction * (a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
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
    } finally {
      if (request) {
        this.activeRequests.delete(request);
      }
      if (timer !== undefined) {
        clearTimeout(timer);
      }

    }
  }

  private handleError(error: unknown) {
    return handleToolError('GetEventsTool', 'Failed to retrieve events', error);
  }
}
