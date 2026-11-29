"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PriceService = exports.COINGECKO_TOKEN_MAP = void 0;
const operators_1 = require("rxjs/operators");
const rxjs_1 = require("rxjs");
exports.COINGECKO_TOKEN_MAP = {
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
class PriceService {
    static { this.EUR = 'EUR'; }
    static { this.USD = 'USD'; }
    static { this.refreshIntervalMs = 60_000; }
    constructor(downloadService) {
        this.downloadService = downloadService;
    }
    /**
     * Normalize native and Rosen-wrapped currencies.
     *
     * rsBTC  -> BTC
     * rsADA  -> ADA
     * rsFIRO -> FIRO
     * rsERG  -> ERG
     * RSN    -> RSN
     */
    normalizeCurrency(currency) {
        const symbol = currency.trim().toUpperCase();
        if (symbol === PriceService.EUR ||
            symbol === PriceService.USD ||
            Object.prototype.hasOwnProperty.call(exports.COINGECKO_TOKEN_MAP, symbol)) {
            return symbol;
        }
        if (symbol.startsWith('RS')) {
            const underlying = symbol.substring(2);
            if (Object.prototype.hasOwnProperty.call(exports.COINGECKO_TOKEN_MAP, underlying)) {
                return underlying;
            }
        }
        return symbol;
    }
    /**
     * Convert between supported crypto and fiat currencies.
     * Returns NaN when a market price is unavailable.
     */
    convert(amount, from, to) {
        const source = this.normalizeCurrency(from);
        const target = this.normalizeCurrency(to);
        if (!Number.isFinite(amount)) {
            return (0, rxjs_1.of)(NaN);
        }
        if (source === target) {
            return (0, rxjs_1.of)(amount);
        }
        return this.getPrices().pipe((0, operators_1.map)((rates) => {
            const directRate = rates[source]?.[target];
            if (directRate !== undefined) {
                return directRate * amount;
            }
            // Cross-currency conversion
            for (const base of [PriceService.EUR, PriceService.USD]) {
                const sourceRate = rates[source]?.[base];
                const targetRate = rates[target]?.[base];
                if (sourceRate !== undefined &&
                    targetRate !== undefined &&
                    targetRate > 0) {
                    return (sourceRate / targetRate) * amount;
                }
            }
            return NaN;
        }));
    }
    /**
     * Get the unit price of a currency.
     */
    getPrice(currency, fiat = PriceService.USD) {
        return this.convert(1, currency, fiat);
    }
    /**
     * Check whether a market price is available.
     */
    hasPrice(currency, fiat = PriceService.USD) {
        return this.getPrice(currency, fiat).pipe((0, operators_1.map)(price => Number.isFinite(price)));
    }
    /**
     * Get all available currency rates.
     */
    getAllPrices() {
        return this.getPrices();
    }
    /**
     * Get all configured native currency symbols.
     */
    getSupportedCurrencies() {
        return Object.keys(exports.COINGECKO_TOKEN_MAP);
    }
    getPrices() {
        return (0, rxjs_1.defer)(() => {
            if (PriceService.pricesInFlight) {
                return PriceService.pricesInFlight;
            }
            if (PriceService.currencyRates &&
                PriceService.lastRefreshTime !== undefined &&
                Date.now() - PriceService.lastRefreshTime <
                    PriceService.refreshIntervalMs) {
                return (0, rxjs_1.of)(PriceService.currencyRates);
            }
            const ids = [
                ...new Set(Object.values(exports.COINGECKO_TOKEN_MAP))
            ].join(',');
            const pricesUrl = `https://api.coingecko.com/api/v3/simple/price` +
                `?ids=${encodeURIComponent(ids)}` +
                `&vs_currencies=eur,usd`;
            let receivedPrices = false;
            PriceService.pricesInFlight =
                this.downloadService
                    .downloadStream(pricesUrl)
                    .pipe((0, operators_1.map)((data) => {
                    const rates = {
                        [PriceService.EUR]: { [PriceService.EUR]: 1 },
                        [PriceService.USD]: { [PriceService.USD]: 1 },
                    };
                    for (const [symbol, id] of Object.entries(exports.COINGECKO_TOKEN_MAP)) {
                        const price = data[id];
                        if (!price) {
                            continue;
                        }
                        const tokenRates = {};
                        if (typeof price.eur === 'number' &&
                            Number.isFinite(price.eur) &&
                            price.eur >= 0) {
                            tokenRates[PriceService.EUR] = price.eur;
                        }
                        if (typeof price.usd === 'number' &&
                            Number.isFinite(price.usd) &&
                            price.usd >= 0) {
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
                    for (const symbol of Object.keys(exports.COINGECKO_TOKEN_MAP)) {
                        const rate = rates[symbol];
                        if (rate?.[PriceService.EUR] > 0 &&
                            rate?.[PriceService.USD] > 0) {
                            rates[PriceService.EUR][PriceService.USD] =
                                rate[PriceService.USD] / rate[PriceService.EUR];
                            rates[PriceService.USD][PriceService.EUR] =
                                rate[PriceService.EUR] / rate[PriceService.USD];
                            break;
                        }
                    }
                    receivedPrices = Object.keys(exports.COINGECKO_TOKEN_MAP).some(symbol => rates[symbol] !== undefined);
                    if (receivedPrices) {
                        PriceService.currencyRates = rates;
                    }
                    return rates;
                }), (0, operators_1.tap)({
                    complete: () => {
                        if (receivedPrices) {
                            PriceService.lastRefreshTime = Date.now();
                        }
                    },
                }), (0, operators_1.finalize)(() => {
                    PriceService.pricesInFlight = undefined;
                }), (0, operators_1.shareReplay)({
                    bufferSize: 1,
                    refCount: false,
                }));
            return PriceService.pricesInFlight;
        });
    }
}
exports.PriceService = PriceService;
//# sourceMappingURL=price.service.js.map