import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, map, of, startWith, switchMap } from 'rxjs';
import { LucideArrowLeft } from '@lucide/angular';
import type {
  ListenerStatistics,
  ListenerSummary,
  VerificationRecord,
} from '@quorum-gate/shared-types';
import { PageState, errorMessage } from '../page-state';

@Component({
  standalone: true,
  selector: 'app-history',
  imports: [DatePipe, DecimalPipe, RouterLink, LucideArrowLeft],
  templateUrl: './history.html',
})
export class History extends PageState {
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.paramMap);
  protected readonly listeners = signal<ListenerSummary[]>([]);
  protected readonly selectedListener = computed(() =>
    this.listeners().find(
      (item) => item.id === this.params()?.get('listenerId'),
    ),
  );
  protected readonly history = signal<VerificationRecord[]>([]);
  protected readonly statistics = signal<ListenerStatistics | null>(null);
  constructor() {
    super();
    this.load(
      (params) =>
        this.api.listeners().pipe(
          switchMap((listeners) => {
            const id = params.get('listenerId') ?? '';
            if (!listeners.some((item) => item.id === id)) {
              return of({
                listeners,
                monitoring: null,
                error: 'The requested listener was not found.',
              });
            }
            return this.api.monitoring(id).pipe(
              map((monitoring) => ({ listeners, monitoring, error: '' })),
              catchError((error: unknown) =>
                of({ listeners, monitoring: null, error: errorMessage(error) }),
              ),
              startWith({ listeners, monitoring: null, error: '' }),
            );
          }),
        ),
      ({ listeners, monitoring, error }) => {
        this.listeners.set(listeners);
        if (error) this.error.set(error);
        if (monitoring) {
          this.history.set(monitoring.history);
          this.statistics.set(monitoring.statistics);
        }
      },
      true,
      () => {
        this.listeners.set([]);
        this.history.set([]);
        this.statistics.set(null);
      },
    );
  }
  protected showListenerList(): void {
    void this.router.navigate(['/']);
  }
}
