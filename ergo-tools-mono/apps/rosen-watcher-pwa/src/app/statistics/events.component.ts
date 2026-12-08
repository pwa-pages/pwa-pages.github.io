import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, Injector, OnInit } from '@angular/core';
import { Event as BridgeEvent, EventType } from '@ergo-tools/service';
import { InfiniteScrollDirective } from 'ngx-infinite-scroll';
import { BaseWatcherComponent } from '../basewatchercomponent';

@Component({
  selector: 'app-events',
  templateUrl: './events.html',
  styleUrl: './events.css',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [CommonModule, InfiniteScrollDirective],
})
export class EventsComponent extends BaseWatcherComponent implements OnInit {
  private readonly pageSize = 100;
  private visibleCount = this.pageSize;
  events: BridgeEvent[] | null = null;
  visibleEvents: BridgeEvent[] = [];

  constructor(injector: Injector) {
    super(injector);
  }

  loadMoreEvents(): void {
    if (!this.events || this.visibleCount >= this.events.length) {
      return;
    }

    this.visibleCount += this.pageSize;
    this.visibleEvents = this.events.slice(0, this.visibleCount);
  }

  override async ngOnInit(): Promise<void> {
    await super.ngOnInit();
    await this.subscribeToEvent(EventType.EventsChanged, (events: BridgeEvent[] | null) => {
      this.events = [...(events ?? [])].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
      );
      this.visibleEvents = this.events.slice(0, this.visibleCount);
    });
    await this.eventService.sendEvent(EventType.EventsRequested);
  }
}
