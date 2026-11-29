import {
  Event,
  EventService,
  EventType,
  ProcessEventService,
} from '@ergo-tools/service';
import { McpServer } from '@modelcontextprotocol/server';
import { loadToolDescription } from './tool-description.js';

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
      },
      async () => {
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

          const result = { events };

          return {
            content: [{ type: 'text' as const, text: JSON.stringify(result) }],
            structuredContent: result,
          };
        } catch (error) {
          console.error('[GetEventsTool] Error:', error);
          const message = error instanceof Error ? error.message : String(error);

          return {
            content: [{
              type: 'text' as const,
              text: `Failed to retrieve events: ${message}`,
            }],
            isError: true,
          };
        } finally {
          if (request) {
            this.activeRequests.delete(request);
          }
          if (timer !== undefined) {
            clearTimeout(timer);
          }
        }
      },
    );
  }
}
