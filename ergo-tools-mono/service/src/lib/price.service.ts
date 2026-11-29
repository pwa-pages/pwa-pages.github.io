
import { finalize, map, shareReplay, tap } from 'rxjs/operators';
import { defer, Observable, of } from 'rxjs';
import { DownloadService } from '.';

export interface CurrencyRates {
  [coinGeckoId: string]: {
    eur?: number;
    usd?: number;
  };
}

export type PriceRates = Record<string, Record<string, number>>;

export const COINGECKO_TOKEN_MAP: Record<string, string> = {
  // Native blockchain currencies
  ERG: 'ergo',
  BTC: 'bitcoin',
  ADA: 'cardano',
  ETH: 'ethereum',
  BNB: 'binancecoin',
  DOGE: 'dogecoin',
  FIRO: 'zcoin',
  CKB: 'nervos-network',
  HNS: 'handshake',

  // Rosen Bridge
  RSN: 'rosen-bridge',

  // Stablecoins
  USDT: 'tether',
  USDC: 'usd-coin',
  DAI: 'dai',

  // Ecosystem tokens
  SPF: 'spectrum-finance',
  PAIDEIA: 'paideia',
  HOSKY: 'hosky',
  FLUX: 'zelcash',
};

export class PriceService {
  public static readonly EUR = 'EUR';
  public static readonly USD = 'USD';

  private static readonly refreshIntervalMs = 60_000;

  private static currencyRates?: PriceRates;
  private static lastRefreshTime?: number;
  private static pricesInFlight?: Observable<PriceRates>;

  constructor(private downloadService: DownloadService) {}

  /**
   * Normalize native and Rosen-wrapped currencies.
   *
   * rsBTC  -> BTC
   * rsADA  -> ADA
   * rsFIRO -> FIRO
   * rsERG  -> ERG
   * RSN    -> RSN
   */
  private normalizeCurrency(currency: string): string {
    const symbol = currency.trim().toUpperCase();

    if (
      symbol === PriceService.EUR ||
      symbol === PriceService.USD ||
      Object.prototype.hasOwnProperty.call(
        COINGECKO_TOKEN_MAP, symbol
      )
    ) {
      return symbol;
    }

    if (symbol.startsWith('RS')) {
      const underlying = symbol.substring(2);

      if (
        Object.prototype.hasOwnProperty.call(
          COINGECKO_TOKEN_MAP, underlying
        )
      ) {
        return underlying;
      }
    }

    return symbol;
  }

  /**
   * Convert between supported crypto and fiat currencies.
   * Returns NaN when a market price is unavailable.
   */
  public convert(
    amount: number,
    from: string,
    to: string
  ): Observable<number> {
    const source = this.normalizeCurrency(from);
    const target = this.normalizeCurrency(to);

    if (!Number.isFinite(amount)) {
      return of(NaN);
    }

    if (source === target) {
      return of(amount);
    }

    return this.getPrices().pipe(
      map((rates: PriceRates) => {
        const directRate = rates[source]?.[target];

        if (directRate !== undefined) {
          return directRate * amount;
        }

        // Cross-currency conversion
        for (const base of [PriceService.EUR, PriceService.USD]) {
          const sourceRate = rates[source]?.[base];
          const targetRate = rates[target]?.[base];

          if (
            sourceRate !== undefined &&
            targetRate !== undefined &&
            targetRate > 0
          ) {
            return (sourceRate / targetRate) * amount;
          }
        }

        return NaN;
      })
    );
  }

  /**
   * Get the unit price of a currency.
   */
  public getPrice(
    currency: string,
    fiat: typeof PriceService.EUR | typeof PriceService.USD =
      PriceService.USD
  ): Observable<number> {
    return this.convert(1, currency, fiat);
  }

  /**
   * Check whether a market price is available.
   */
  public hasPrice(
    currency: string,
    fiat: typeof PriceService.EUR | typeof PriceService.USD =
      PriceService.USD
  ): Observable<boolean> {
    return this.getPrice(currency, fiat).pipe(
      map(price => Number.isFinite(price))
    );
  }

  /**
   * Get all available currency rates.
   */
  public getAllPrices(): Observable<PriceRates> {
    return this.getPrices();
  }

  /**
   * Get all configured native currency symbols.
   */
  public getSupportedCurrencies(): string[] {
    return Object.keys(COINGECKO_TOKEN_MAP);
  }

  private getPrices(): Observable<PriceRates> {
    return defer(() => {
      if (PriceService.pricesInFlight) {
        return PriceService.pricesInFlight;
      }

      if (
        PriceService.currencyRates &&
        PriceService.lastRefreshTime !== undefined &&
        Date.now() - PriceService.lastRefreshTime <
          PriceService.refreshIntervalMs
      ) {
        return of(PriceService.currencyRates);
      }

      const ids = [
        ...new Set(Object.values(COINGECKO_TOKEN_MAP))
      ].join(',');

      const pricesUrl =
        `https://api.coingecko.com/api/v3/simple/price` +
        `?ids=${encodeURIComponent(ids)}` +
        `&vs_currencies=eur,usd`;

      let receivedPrices = false;

      PriceService.pricesInFlight =
        this.downloadService
          .downloadStream<CurrencyRates>(pricesUrl)
          .pipe(
            map((data: CurrencyRates) => {
              const rates: PriceRates = {
                [PriceService.EUR]: { [PriceService.EUR]: 1 },
                [PriceService.USD]: { [PriceService.USD]: 1 },
              };

              for (const [symbol, id] of Object.entries(
                COINGECKO_TOKEN_MAP
              )) {
                const price = data[id];

                if (!price) {
                  continue;
                }

                const tokenRates: Record<string, number> = {};

                if (
                  typeof price.eur === 'number' &&
                  Number.isFinite(price.eur) &&
                  price.eur >= 0
                ) {
                  tokenRates[PriceService.EUR] = price.eur;
                }

                if (
                  typeof price.usd === 'number' &&
                  Number.isFinite(price.usd) &&
                  price.usd >= 0
                ) {
                  tokenRates[PriceService.USD] = price.usd;
                }

                if (Object.keys(tokenRates).length > 0) {
                  rates[symbol] = tokenRates;

                  // Also expose Rosen-wrapped token prices.
                  if (symbol !== 'RSN') {
                    rates[`rs${symbol}`] = tokenRates;
                  }
                }
              }

              // Derive EUR/USD exchange rates from any
              // available asset with both fiat prices.
              for (const symbol of Object.keys(
                COINGECKO_TOKEN_MAP
              )) {
                const rate = rates[symbol];

                if (
                  rate?.[PriceService.EUR] > 0 &&
                  rate?.[PriceService.USD] > 0
                ) {
                  rates[PriceService.EUR][PriceService.USD] =
                    rate[PriceService.USD] / rate[PriceService.EUR];
                  rates[PriceService.USD][PriceService.EUR] =
                    rate[PriceService.EUR] / rate[PriceService.USD];
                  break;
                }
              }

              receivedPrices = Object.keys(
                COINGECKO_TOKEN_MAP
              ).some(symbol => rates[symbol] !== undefined);

              if (receivedPrices) {
                PriceService.currencyRates = rates;
              }

              return rates;
            }),
            tap({
              complete: () => {
                if (receivedPrices) {
                  PriceService.lastRefreshTime = Date.now();
                }
              },
            }),
            finalize(() => {
              PriceService.pricesInFlight = undefined;
            }),
            shareReplay({
              bufferSize: 1,
              refCount: false,
            })
          );

      return PriceService.pricesInFlight;
    });
  }
}
