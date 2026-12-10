import { Directive, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap } from '@angular/router';
import { EMPTY, Observable, Subject, combineLatest, of, timer } from 'rxjs';
import {
  catchError,
  exhaustMap,
  startWith,
  switchMap,
  tap,
} from 'rxjs/operators';
import { GatewayApi } from './gateway-api';
import { Session } from './session';

export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'error' in error) {
    const response = error.error;
    if (response && typeof response === 'object' && 'error' in response) {
      return String(response.error);
    }
  }
  return error instanceof Error ? error.message : 'Request failed';
}

@Directive()
export abstract class PageState {
  protected readonly api = inject(GatewayApi);
  protected readonly route = inject(ActivatedRoute);
  protected readonly session = inject(Session);
  protected readonly destroyRef = inject(DestroyRef);
  private readonly refreshRequests = new Subject<void>();
  private context = 0;
  protected readonly error = signal('');
  protected readonly busy = signal(false);

  protected constructor() {
    this.destroyRef.onDestroy(() => this.context++);
  }

  protected currentContext(): number {
    return this.context;
  }

  protected isCurrent(context: number): boolean {
    return context === this.context;
  }

  protected load<T>(
    request: (params: ParamMap) => Observable<T>,
    receive: (value: T, params: ParamMap) => void,
    polling = false,
    reset: () => void = () => undefined,
  ): void {
    combineLatest([this.session.tokenChanges, this.route.paramMap])
      .pipe(
        switchMap(([token, params]) => {
          this.context++;
          return this.refreshRequests.pipe(
            startWith(undefined),
            switchMap(() => {
              this.error.set('');
              reset();
              if (!token) {
                this.busy.set(false);
                return EMPTY;
              }
              this.busy.set(true);
              return (polling ? timer(0, 8000) : of(0)).pipe(
                exhaustMap(() =>
                  request(params).pipe(
                    tap((value) => {
                      this.error.set('');
                      receive(value, params);
                      this.busy.set(false);
                    }),
                    catchError((error: unknown) => {
                      this.error.set(errorMessage(error));
                      this.busy.set(false);
                      return EMPTY;
                    }),
                  ),
                ),
              );
            }),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  protected refresh(): void {
    this.refreshRequests.next();
  }
}
