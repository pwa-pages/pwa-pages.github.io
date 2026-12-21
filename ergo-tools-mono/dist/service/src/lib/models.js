"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WatchersStats = exports.WatchersAmounts = exports.Register = exports.ChainChartPerformance = exports.ChartPerformance = exports.ChartPoint = exports.ChainPerfChartDataSet = exports.ChartDataSet = exports.WatchersPerformanceStats = exports.WatcherPerformanceAddressStat = exports.MyWatchersStats = exports.WatcherInfo = exports.Token = exports.Input = exports.Event = exports.EventStatus = exports.Asset = exports.Address = exports.EventType = void 0;
exports.getChainTypeForRosenChain = getChainTypeForRosenChain;
exports.findRosenToken = findRosenToken;
exports.getSignificantDecimals = getSignificantDecimals;
exports.findNativeToken = findNativeToken;
exports.normalizeRosenAmount = normalizeRosenAmount;
exports.initializeTransactionRegisters = initializeTransactionRegisters;
exports.createChainNumber = createChainNumber;
const tslib_1 = require("tslib");
const chain_service_1 = require("./chain.service");
const constants_1 = require("./constants");
const serializer_1 = require("@fleet-sdk/serializer");
const tokensMap_json_1 = tslib_1.__importDefault(require("./rosen/tokensMap.json"));
const tokens = tokensMap_json_1.default.tokens;
const chainTypeByName = new Map(Object.values(chain_service_1.ChainType).map((chainType) => [chainType.toLowerCase(), chainType]));
const rosenChainTypeByName = new Map();
for (const tokenSet of tokens) {
    for (const chainName of Object.keys(tokenSet)) {
        const normalizedName = chainName.toLowerCase();
        const chainType = chainTypeByName.get(normalizedName) ??
            (normalizedName === 'bitcoin-runes' ? chain_service_1.ChainType.Runes : undefined);
        if (chainType) {
            rosenChainTypeByName.set(normalizedName, chainType);
        }
    }
}
function getChainTypeForRosenChain(chain) {
    const normalizedName = chain.toLowerCase();
    const chainType = rosenChainTypeByName.get(normalizedName) ?? chainTypeByName.get(normalizedName);
    if (!chainType) {
        throw new Error(`Unknown Rosen chain "${chain}"`);
    }
    return chainType;
}
function findRosenToken(chain, tokenId) {
    return tokens.find(tokenSet => tokenSet[chain]?.tokenId === tokenId);
}
function getSignificantDecimals(chain, tokenId) {
    const tokenSet = findRosenToken(chain, tokenId);
    if (!tokenSet) {
        return undefined;
    }
    const decimals = Object.values(tokenSet)
        .filter((token) => token !== undefined)
        .map(token => token.decimals);
    return decimals.length > 0
        ? Math.min(...decimals)
        : undefined;
}
function findNativeToken(chain, tokenId) {
    const tokenSet = findRosenToken(chain, tokenId);
    if (!tokenSet) {
        return undefined;
    }
    return Object.values(tokenSet).find(token => token?.residency === 'native');
}
function normalizeRosenAmount(amount, chain, tokenId) {
    const decimals = getSignificantDecimals(chain, tokenId);
    return decimals === undefined
        ? NaN
        : amount / 10 ** decimals;
}
var EventType;
(function (EventType) {
    EventType["StartFullDownload"] = "StartFullDownload";
    EventType["EndFullDownload"] = "EndFullDownload";
    EventType["RefreshInputs"] = "RefreshInputs";
    EventType["InputsChanged"] = "InputsChanged";
    EventType["ChainPerfChartChanged"] = "PerfChartChanged";
    EventType["SwipeActivated"] = "SwipeActivated";
    EventType["SwipeDeActivated"] = "SwipeDeActivated";
    EventType["SwipeVertical"] = "SwipeVertical";
    EventType["StatisticsRequested"] = "StatisticsRequested";
    EventType["MyWatcherStatsRequested"] = "MyWatcherStatsRequested";
    EventType["ReportsRequested"] = "ReportsRequested";
    EventType["AllWatchersDataRequested"] = "AllWatchersDataRequested";
    EventType["RequestInputsDownload"] = "RequestInputsDownload";
    EventType["WatcherStatsRequested"] = "WatcherStatsRequested";
    EventType["SettingsScreenLoaded"] = "SettingsScreenLoaded";
    EventType["ChainPerformanceRequested"] = "ChainPerformanceRequested";
    EventType["AddressChartChanged"] = "AddressChartChanged";
    EventType["WindowResized"] = "WindowResized";
    EventType["VersionUpdated"] = "VersionUpdated";
    EventType["WatchersStatsChanged"] = "WatchersStatsChanged";
    EventType["PermitsStatsChanged"] = "PermitsStatsChanged";
    EventType["ChainPerformanceChartsChanged"] = "ChainPerformanceChartsChanged";
    EventType["PerformanceChartsChanged"] = "PerformanceChartsChanged";
    EventType["StatisticsChartChanged"] = "StatisticsChartChanged";
    EventType["PermitsChanged"] = "PermitsChanged";
    EventType["RefreshPermits"] = "RefreshPermits";
    EventType["AddressPermitsDownloaded"] = "AddressPermitsDownloaded";
    EventType["ReportsChanged"] = "ReportsChanged";
    EventType["AllReportsDataAvailable"] = "ALLReportsDataAvailable";
    EventType["AllEventsAvailable"] = "AllEventsAvaialble";
    EventType["MyWatcherStatsRequestFinished"] = "MyWatcherStatsRequestFinished";
    EventType["EventsRequested"] = "EventsRequested";
    EventType["EventsChanged"] = "EventsChanged";
})(EventType || (exports.EventType = EventType = {}));
class Address {
    constructor(address, chainType, active = true, ownAddress = false) {
        this.active = true;
        this.address = address;
        this.Address = address;
        this.smallAddressForDisplay = address.substring(0, 6) + '...';
        this.largeAddressForDisplay =
            address.substring(0, 6) +
                '...' +
                address.substring(address.length - 6, address.length);
        this.chainType = chainType;
        this.active = active;
        this.ownAddress = ownAddress;
    }
}
exports.Address = Address;
class Asset {
    constructor(amount, name, decimals, type, tokenId) {
        this.amount = amount;
        this.name = name;
        this.decimals = decimals;
        this.type = type;
        this.tokenId = tokenId;
    }
}
exports.Asset = Asset;
var EventStatus;
(function (EventStatus) {
    EventStatus["Processing"] = "Processing";
    EventStatus["Completed"] = "Completed";
})(EventStatus || (exports.EventStatus = EventStatus = {}));
class Event {
    constructor(sourceChain, destinationChain, sourceAddress, destinationAddress, amount, bridgeFee, sourceTokenId, destinationTokenId, networkFee, id, amountUSD, amountEUR, date, tokenName, status) {
        this.sourceChain = sourceChain;
        this.destinationChain = destinationChain;
        this.sourceAddress = sourceAddress;
        this.destinationAddress = destinationAddress;
        this.amount = amount;
        this.bridgeFee = bridgeFee;
        this.sourceTokenId = sourceTokenId;
        this.destinationTokenId = destinationTokenId;
        this.networkFee = networkFee;
        this.id = id;
        this.amountUSD = amountUSD;
        this.amountEUR = amountEUR;
        this.date = date;
        this.tokenName = tokenName;
        this.status = status;
    }
}
exports.Event = Event;
class Input {
    constructor(inputDate, address, outputCreatedAt, assets, outputAddress, boxId, accumulatedAmount, amount, chainType) {
        this.outputAddress = outputAddress;
        this.inputDate = inputDate;
        this.assets = assets;
        this.boxId = boxId;
        this.outputCreatedAt = outputCreatedAt;
        this.address = address;
        this.accumulatedAmount = accumulatedAmount;
        this.amount = amount;
        this.chainType = chainType;
        this.additionalRegisters = null;
    }
}
exports.Input = Input;
class Token {
    constructor(tokenId, amount, decimals, name, tokenType) {
        this.tokenId = tokenId;
        this.amount = amount;
        this.decimals = decimals;
        this.name = name;
        this.tokenType = tokenType;
    }
}
exports.Token = Token;
class WatcherInfo {
    constructor(tokens) {
        this.tokens = tokens;
    }
}
exports.WatcherInfo = WatcherInfo;
class MyWatchersStats {
}
exports.MyWatchersStats = MyWatchersStats;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
class WatcherPerformanceAddressStat {
}
exports.WatcherPerformanceAddressStat = WatcherPerformanceAddressStat;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
class WatchersPerformanceStats {
}
exports.WatchersPerformanceStats = WatchersPerformanceStats;
class ChartDataSet {
    constructor(chartColor) {
        this.label = '';
        this.data = [];
        this.backgroundColor = chartColor;
        this.pointBackgroundColor = chartColor;
        this.borderColor = chartColor;
        this.borderWidth = 0;
        this.borderSkipped = false;
    }
}
exports.ChartDataSet = ChartDataSet;
class ChainPerfChartDataSet {
    constructor(chartColor) {
        this.label = '';
        this.data = [];
        this.backgroundColor = chartColor;
        this.pointBackgroundColor = chartColor;
        this.borderColor = chartColor;
        this.borderWidth = 0;
        this.borderSkipped = false;
    }
}
exports.ChainPerfChartDataSet = ChainPerfChartDataSet;
class ChartPoint {
    constructor(x, y) {
        this.x = x;
        this.y = y;
    }
}
exports.ChartPoint = ChartPoint;
class ChartPerformance {
    constructor(address, addressForDisplay, chart, color, chainType) {
        this.address = address;
        this.addressForDisplay = addressForDisplay;
        this.chart = chart;
        this.chainType = chainType;
        this.color = color;
    }
}
exports.ChartPerformance = ChartPerformance;
class ChainChartPerformance {
    constructor(address, addressForDisplay, chart, color, chainType) {
        this.address = address;
        this.addressForDisplay = addressForDisplay;
        this.chart = chart;
        this.chainType = chainType;
        this.color = color;
    }
}
exports.ChainChartPerformance = ChainChartPerformance;
function initializeTransactionRegisters(transactions) {
    for (const tx of transactions) {
        for (const box of [...tx.inputs, ...tx.outputs]) {
            const registers = box.additionalRegisters;
            if (!registers)
                continue;
            for (const key of Object.keys(registers)) {
                const id = key;
                const register = registers[id];
                if (typeof register === 'string') {
                    registers[id] = new Register(register);
                }
                else if (register && !(register instanceof Register)) {
                    registers[id] = new Register(register.serializedValue);
                }
            }
        }
    }
    return transactions;
}
class Register {
    constructor(serializedValue = null) {
        this.decodedValue = undefined;
        this.serializedValue = null;
        this.serializedValue = serializedValue;
    }
    get value() {
        if (this.decodedValue === undefined) {
            this.decodedValue = this.deserialize();
        }
        return this.decodedValue;
    }
    deserialize() {
        if (!this.serializedValue) {
            return null;
        }
        return serializer_1.SConstant.from(this.serializedValue);
    }
}
exports.Register = Register;
function createChainNumber() {
    return Object.fromEntries((0, chain_service_1.getChainTypes)().map((key) => [key, undefined]));
}
function createChainNumberMap(getValue) {
    return Object.fromEntries((0, chain_service_1.getChainTypes)().map((chainType) => [chainType, getValue(chainType)]));
}
class WatchersAmounts {
}
exports.WatchersAmounts = WatchersAmounts;
class WatchersStats {
    constructor() {
        this.activePermitCount = createChainNumber();
        this.bulkPermitCount = createChainNumber();
        this.chainLockedERG = createChainNumber();
        this.chainLockedRSN = createChainNumber();
        this.chainPermitCount = createChainNumber();
        this.chainWatcherCount = createChainNumber();
        this.permitCost = createChainNumberMap((chainType) => (0, constants_1.getPermitCost)(chainType));
        this.triggerPermitCount = createChainNumber();
        this.watcherCollateralERG = createChainNumberMap(constants_1.rs_WatcherCollateralERG);
        this.watcherCollateralRSN = createChainNumberMap(constants_1.rs_WatcherCollateralRSN);
        this.watchersAmountsPerCurrency = Object.fromEntries(Object.values(constants_1.Currency).map((currency) => [
            currency,
            new WatchersAmounts(),
        ]));
    }
}
exports.WatchersStats = WatchersStats;
//# sourceMappingURL=models.js.map