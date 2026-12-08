import { Signal, signal } from '@angular/core';
import { concatMap, finalize, map } from 'rxjs/operators';
import { Observable } from 'rxjs';
import { PriceService } from './price.service';
import { DownloadService, EventSender } from '.';
import { getActiveChainTypes, permitAddresses, getChainTypes, permitTriggerAddresses, chainTypeTokens, permitBulkAddresses, chainTypeWatcherIdentifier, ChainType } from './chain.service';
import { Currency, rs_WatcherCollateralRSN, rs_WatcherCollateralERG, getPermitCost, watcherStatsEventIdentifier } from './constants';
import { WatchersStats, WatcherInfo, Token, EventType, Address } from './models';


export class WatchersDataService {
  isChainTypeActive(chainType: string): boolean {
    return (getActiveChainTypes() as string[]).includes(chainType);
  }

  readonly rsnToken =
    '8b08cdd5449a9592a9e79711d7d79249d7a03c535d17efaee83e216e80a44c4b';
  readonly watchersStatsSignal = signal<WatchersStats>(new WatchersStats());
  readonly watchersStats = new WatchersStats();


  busyCounter = 0;

  constructor(
    private downloadService: DownloadService,
    private priceService: PriceService,
    private eventSender: EventSender
  ) {
  }

  getWatcherStats(): Signal<WatchersStats> {
    return this.watchersStatsSignal;
  }

  getWatchersInfo(): Observable<WatcherInfo> {
    const result = this.downloadService.downloadBalance(
      'SiDFfCzE1MKdUevq1vCRN1vA7ZWNQD3gPBXdGSJ3xxDbh6x1YHb9PRJgFM7kS9YUFNmP5giWuL9NLhsvhYLvvfwLQb8MZ3NM9yvLyYRixmVLnBS7QoiYSYj3ijuHVFnMtp538uGxXLfRF6bsaW68dbnjDuHMVtNccjHYgSTBiWNkWja8sDMSm635rvMeB61ARKpTQmR5Wf1T9NJnVutjazhX9nABq8L46d2jSYgtKVDiSv4cFZPZ4Y5S1fDDJYP2PLnKx3gRFqN89JWHhGWwh5SQgU73Dc2EbHQx3G39Ah6MSntJKc345LW6AnZjqqc2qg8xsNXtdxD6NcuWWnKnYrXABKPR6Tc7isRb4FoGxn7dWPaMDEhxCH2GsTNjM1CdYqdEEXauFkPiA2faRY6qDkVKdZ2G4wDdRcTUcyxK5KCciGi3UgCWpPxuXDp6b3YMBMqPan78xM2ttrDeS4ns1vq9rhPEyJG9Gj3m7epBMEXh6vdjLA5pCwnKMySyHNYviTv7nwCxG1A4bEzFNTxKqoJLHD1gUssBC2xrrkxj3ubgGz3YN6L5jVKmzce16XPVtqZfusiAC611kX34Hd4F9oCU'
    );

    return result;
  }

  getPermitsInfo(chainType: string): Observable<Token | undefined> {
    const address = permitAddresses[chainType as keyof typeof permitAddresses];
    if (address == null) {
      return new Observable<Token | undefined>((subscriber) => {
        subscriber.next(undefined);
        subscriber.complete();
      });
    }
    return this.downloadPermitInfo(address, this.rsnToken, null, chainType as ChainType);
  }

  private updateTotal(
    map: Record<string, number | undefined>,
  ): number | undefined {
    return Object.values(map).reduce((acc, val) => (acc ?? 0) + (val ?? 0), 0);
  }

  private trackCompletion<T>(
    source: Observable<T>,
    completions: Promise<void>[],
  ): Observable<T> {
    let complete!: () => void;
    completions.push(new Promise<void>((resolve) => {
      complete = resolve;
    }));
    return source.pipe(finalize(() => complete()));
  }

  private convertCurrencies(chainType: ChainType, completions?: Promise<void>[]): void {
    Object.values(Currency).forEach((currency) => {
      const conversions = [
        {
          amount: rs_WatcherCollateralRSN('Ergo'),
          from: 'RSN',
          callback: (c: number) =>
          (this.watchersStats.watchersAmountsPerCurrency[
            currency
          ].rsnCollateral = c),
        },
        {
          amount: rs_WatcherCollateralERG('Ergo'),
          from: 'ERG',
          callback: (c: number) =>
          (this.watchersStats.watchersAmountsPerCurrency[
            currency
          ].ergCollateral = c),
        },
        {
          amount: getPermitCost(chainType),
          from: 'RSN',
          callback: (c: number) =>
          (this.watchersStats.watchersAmountsPerCurrency[
            currency
          ].permitValue = c),
        },
        {
          amount: this.watchersStats.totalLockedERG ?? 0,
          from: 'ERG',
          callback: (l: number) =>
          (this.watchersStats.watchersAmountsPerCurrency[
            currency
          ].totalLockedERG = l),
        },
        {
          amount:
            (this.watchersStats.totalLockedRSN ?? 0) +
            getPermitCost(chainType) * (this.watchersStats.totalPermitCount ?? 0),
          from: 'RSN',
          callback: (l: number) =>
          (this.watchersStats.watchersAmountsPerCurrency[
            currency
          ].totalLockedRSN = l),
        },
      ];

      conversions.forEach(({ amount, from, callback }) => {
        const conversion = this.priceService.convert(amount, from, currency ?? '');
        (completions ? this.trackCompletion(conversion, completions) : conversion)
          .subscribe({
            next: callback,
            error: (error) => console.error('Failed to convert watcher currency:', error),
          });
      });
    });
  }

  private updateTotalLocked(): void {
    Object.values(Currency).forEach((currency) => {
      this.watchersStats.watchersAmountsPerCurrency[currency].totalLocked =
        (this.watchersStats.watchersAmountsPerCurrency[currency]
          .totalLockedERG ?? 0) +
        (this.watchersStats.watchersAmountsPerCurrency[currency]
          .totalLockedRSN ?? 0);
    });
  }
  private getValue(
    map: Record<string, number | undefined>,
    chainType: string,
    multiplier: number,
  ): number {
    return (map[chainType] ?? 0) * multiplier;
  }

  async setLockedAmounts(chainType: ChainType, completions?: Promise<void>[]): Promise<void> {
    this.watchersStats.chainLockedRSN[chainType] =
      this.getValue(
        this.watchersStats.chainPermitCount,
        chainType,
        getPermitCost(chainType),
      ) +
      this.getValue(
        this.watchersStats.chainWatcherCount,
        chainType,
        rs_WatcherCollateralRSN(chainType)
      );

    this.watchersStats.chainLockedERG[chainType] = this.getValue(
      this.watchersStats.chainWatcherCount,
      chainType,
      rs_WatcherCollateralERG(chainType),
    );

    getChainTypes().forEach((c) => {
      this.watchersStats.activePermitCount[c] =
        (this.watchersStats.bulkPermitCount[c] ?? 0) +
        (this.watchersStats.triggerPermitCount[c] ?? 0);
    });

    this.watchersStats.totalWatcherCount = this.updateTotal(
      this.watchersStats.chainWatcherCount,
    );
    this.watchersStats.totalPermitCount = this.updateTotal(
      this.watchersStats.chainPermitCount,
    );
    this.watchersStats.totalActivePermitCount = this.updateTotal(
      this.watchersStats.activePermitCount,
    );
    this.watchersStats.totalLockedRSN = this.updateTotal(
      this.watchersStats.chainLockedRSN,
    );
    this.watchersStats.totalLockedERG = this.updateTotal(
      this.watchersStats.chainLockedERG,
    );

    await this.currencyUpdate(chainType, completions);
  }

  async currencyUpdate(chainType: ChainType, completions?: Promise<void>[]): Promise<void> {
    this.convertCurrencies(chainType, completions);
    this.updateTotalLocked();

    Object.values(Currency).forEach((currency) => {
      this.watchersStats.watchersAmountsPerCurrency[currency].watcherValue =
        (this.watchersStats.watchersAmountsPerCurrency[currency]
          .rsnCollateral ?? 0) +
        (this.watchersStats.watchersAmountsPerCurrency[currency]
          .ergCollateral ?? 0);
    });

    const newStats = JSON.stringify(this.watchersStats);
    if (JSON.stringify(this.watchersStatsSignal()) !== newStats) {
      this.watchersStatsSignal.set(JSON.parse(newStats));
          await this.eventSender?.sendEvent({
            type: EventType.WatchersStatsChanged,
            data: this.watchersStats,
          });

    }
  }

  private downloadPermitInfo(
    address: string,
    tokenId: string | null,
    tokenName: string | null,
    chainType: ChainType,
  ) {
    var a = new Address(address, null);

    console.log(`Downloading balance for address: ${a.largeAddressForDisplay}`);

    return this.downloadService.downloadBalance(address).pipe(
      map((result) => {
        const token = result.tokens.find(
          (token: Token) =>
            (tokenId && token.tokenId === tokenId) ||
            (tokenName && token.name === tokenName),
        );
        return token && {
          ...token,
          amount: Math.floor(token.amount / (getPermitCost(chainType) * Math.pow(10, token.decimals))),
        };
      }),
    );
  }

  getTriggerPermitsInfo(chainType: string): Observable<Token | undefined> {
    const address = permitTriggerAddresses[chainType as keyof typeof permitTriggerAddresses];
    if (address === null) {
      return new Observable<Token | undefined>((subscriber) => {
        subscriber.next(undefined);
        subscriber.complete();
      });
    }

    return this.downloadPermitInfo(address, null, chainTypeTokens[chainType], chainType as ChainType);
  }

  getBulkPermitsInfo(chainType: string): Observable<Token | undefined> {
    const address = permitBulkAddresses[chainType as keyof typeof permitBulkAddresses];

    if (address === null) {
      return new Observable<Token | undefined>((subscriber) => {
        subscriber.next(undefined);
        subscriber.complete();
      });
    }

    return this.downloadPermitInfo(address, null, chainTypeTokens[chainType], chainType as ChainType);
  }

  async download(): Promise<Signal<WatchersStats>> {

    await this.eventSender.sendEvent({ type: EventType.StartFullDownload, data: watcherStatsEventIdentifier });

    const balanceCompletions: Promise<void>[] = [];
    const conversionCompletions: Promise<void>[] = [];

    getChainTypes().forEach((c) => {
      if (permitTriggerAddresses[c as ChainType]) {
        this.trackCompletion(this.getTriggerPermitsInfo(c).pipe(
          concatMap(async (permitsInfo) => {
            this.watchersStats.triggerPermitCount[c] = permitsInfo?.amount;
            await this.setLockedAmounts(c as ChainType, conversionCompletions);
          }),
        ), balanceCompletions).subscribe({
          error: (error) => console.error(`Failed to download trigger permits for ${c}:`, error),
        });
      }

      if (permitBulkAddresses[c as ChainType]) {
        this.trackCompletion(this.getBulkPermitsInfo(c).pipe(
          concatMap(async (permitsInfo) => {
            this.watchersStats.bulkPermitCount[c] = permitsInfo?.amount;
            await this.setLockedAmounts(c as ChainType, conversionCompletions);
          }),
        ), balanceCompletions).subscribe({
          error: (error) => console.error(`Failed to download bulk permits for ${c}:`, error),
        });
      }
    });

    this.trackCompletion(
      this.getWatchersInfo().pipe(
        concatMap(async (watcherInfo) => {
          const results = await Promise.allSettled(getChainTypes().map(async (c) => {
            const amount =
              watcherInfo.tokens.find(
                (token: Token) => token.name === chainTypeWatcherIdentifier[c],
              )?.amount ?? 0;
            this.watchersStats.chainWatcherCount[c] = amount;
            await this.setLockedAmounts(c as ChainType, conversionCompletions);
          }));
          const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
          if (failures.length > 0) {
            throw new AggregateError(failures.map((failure) => failure.reason), 'Failed to update watcher balances');
          }
        }),
      ), balanceCompletions,
    ).subscribe({
      error: (error) => console.error('Failed to download watcher balances:', error),
    });

    getChainTypes().forEach((c) => {
      if (!permitAddresses[c as ChainType]) return;
      this.trackCompletion(this.getPermitsInfo(c).pipe(
        concatMap(async (permitsInfo) => {
          this.watchersStats.chainPermitCount[c] = permitsInfo?.amount;
          await this.setLockedAmounts(c as ChainType, conversionCompletions);
        }),
      ), balanceCompletions).subscribe({
        error: (error) => console.error(`Failed to download permits for ${c}:`, error),
      });
    });

    // Balance emissions can start more conversion requests, so collect those first.
    void Promise.all(balanceCompletions)
      .then(() => Promise.all(conversionCompletions))
      .then(() => this.eventSender.sendEvent({ type: EventType.EndFullDownload, data: watcherStatsEventIdentifier }))
      .catch((error) => console.error('Failed to finish watcher statistics download:', error));

    return this.watchersStatsSignal;
  }
}
