import { Observable } from 'rxjs';
import { DownloadService } from '.';
export interface CurrencyRates {
    [coinGeckoId: string]: {
        eur?: number;
        usd?: number;
    };
}
export type PriceRates = Record<string, Record<string, number>>;
export declare const COINGECKO_TOKEN_MAP: Record<string, string>;
export declare class PriceService {
    private downloadService;
    static readonly EUR = "EUR";
    static readonly USD = "USD";
    private static readonly refreshIntervalMs;
    private static currencyRates?;
    private static lastRefreshTime?;
    private static pricesInFlight?;
    constructor(downloadService: DownloadService);
    /**
     * Normalize native and Rosen-wrapped currencies.
     *
     * rsBTC  -> BTC
     * rsADA  -> ADA
     * rsFIRO -> FIRO
     * rsERG  -> ERG
     * RSN    -> RSN
     */
    private normalizeCurrency;
    /**
     * Convert between supported crypto and fiat currencies.
     * Returns NaN when a market price is unavailable.
     */
    convert(amount: number, from: string, to: string): Observable<number>;
    /**
     * Get the unit price of a currency.
     */
    getPrice(currency: string, fiat?: typeof PriceService.EUR | typeof PriceService.USD): Observable<number>;
    /**
     * Check whether a market price is available.
     */
    hasPrice(currency: string, fiat?: typeof PriceService.EUR | typeof PriceService.USD): Observable<boolean>;
    /**
     * Get all available currency rates.
     */
    getAllPrices(): Observable<PriceRates>;
    /**
     * Get all configured native currency symbols.
     */
    getSupportedCurrencies(): string[];
    private getPrices;
}
