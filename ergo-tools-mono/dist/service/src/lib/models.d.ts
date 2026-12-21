import { ChainType } from "./chain.service";
import { SConstant } from '@fleet-sdk/serializer';
export interface RosenChainToken {
    tokenId: string;
    name: string;
    decimals: number;
    type: string;
    residency: string;
    extra: Record<string, unknown>;
}
export type RosenTokenSet = Partial<Record<string, RosenChainToken>>;
export declare function getChainTypeForRosenChain(chain: string): ChainType;
export declare function findRosenToken(chain: string, tokenId: string): RosenTokenSet | undefined;
export declare function getSignificantDecimals(chain: string, tokenId: string): number | undefined;
export declare function findNativeToken(chain: string, tokenId: string): RosenChainToken | undefined;
export declare function normalizeRosenAmount(amount: number, chain: string, tokenId: string): number;
export declare enum EventType {
    StartFullDownload = "StartFullDownload",
    EndFullDownload = "EndFullDownload",
    RefreshInputs = "RefreshInputs",
    InputsChanged = "InputsChanged",
    ChainPerfChartChanged = "PerfChartChanged",
    SwipeActivated = "SwipeActivated",
    SwipeDeActivated = "SwipeDeActivated",
    SwipeVertical = "SwipeVertical",
    StatisticsRequested = "StatisticsRequested",
    MyWatcherStatsRequested = "MyWatcherStatsRequested",
    ReportsRequested = "ReportsRequested",
    AllWatchersDataRequested = "AllWatchersDataRequested",
    RequestInputsDownload = "RequestInputsDownload",
    WatcherStatsRequested = "WatcherStatsRequested",
    SettingsScreenLoaded = "SettingsScreenLoaded",
    ChainPerformanceRequested = "ChainPerformanceRequested",
    AddressChartChanged = "AddressChartChanged",
    WindowResized = "WindowResized",
    VersionUpdated = "VersionUpdated",
    WatchersStatsChanged = "WatchersStatsChanged",
    PermitsStatsChanged = "PermitsStatsChanged",
    ChainPerformanceChartsChanged = "ChainPerformanceChartsChanged",
    PerformanceChartsChanged = "PerformanceChartsChanged",
    StatisticsChartChanged = "StatisticsChartChanged",
    PermitsChanged = "PermitsChanged",
    RefreshPermits = "RefreshPermits",
    AddressPermitsDownloaded = "AddressPermitsDownloaded",
    ReportsChanged = "ReportsChanged",
    AllReportsDataAvailable = "ALLReportsDataAvailable",
    AllEventsAvailable = "AllEventsAvaialble",
    MyWatcherStatsRequestFinished = "MyWatcherStatsRequestFinished",
    EventsRequested = "EventsRequested",
    EventsChanged = "EventsChanged"
}
export declare class Address {
    address: string;
    Address: string;
    active: boolean;
    chainType: string | null | undefined;
    smallAddressForDisplay: string;
    largeAddressForDisplay: string;
    ownAddress?: boolean;
    constructor(address: string, chainType: string | null | undefined, active?: boolean, ownAddress?: boolean);
}
export declare class Asset {
    amount: number;
    name: string;
    decimals: number;
    type: string;
    tokenId: string | null;
    constructor(amount: number, name: string, decimals: number, type: string, tokenId: string | null);
}
export declare enum EventStatus {
    Processing = "Processing",
    Completed = "Completed"
}
export declare class Event {
    sourceChain: ChainType | null;
    destinationChain: ChainType | null;
    sourceAddress: string | null;
    destinationAddress: string | null;
    amount: number | null;
    bridgeFee: number | null;
    sourceTokenId: string | null;
    destinationTokenId: string | null;
    networkFee: number | null;
    id: string | null;
    amountUSD: number | null;
    amountEUR: number | null;
    date: Date;
    tokenName: string | undefined | null;
    status: EventStatus;
    constructor(sourceChain: ChainType | null, destinationChain: ChainType | null, sourceAddress: string | null, destinationAddress: string | null, amount: number | null, bridgeFee: number | null, sourceTokenId: string | null, destinationTokenId: string | null, networkFee: number | null, id: string | null, amountUSD: number | null, amountEUR: number | null, date: Date, tokenName: string | undefined | null, status: EventStatus);
}
export declare class Input {
    outputAddress: string;
    inputDate: Date;
    boxId: string;
    assets: Asset[];
    outputCreatedAt: number;
    address: string;
    accumulatedAmount?: number;
    amount?: number;
    chainType?: string | null;
    additionalRegisters: AdditionalRegisters | null;
    constructor(inputDate: Date, address: string, outputCreatedAt: number, assets: Asset[], outputAddress: string, boxId: string, accumulatedAmount?: number, amount?: number, chainType?: string | null);
}
export declare class Token {
    tokenId: string;
    amount: number;
    decimals: number;
    name: string;
    tokenType: string;
    constructor(tokenId: string, amount: number, decimals: number, name: string, tokenType: string);
}
export declare class WatcherInfo {
    tokens: Token[];
    constructor(tokens: Token[]);
}
export declare class MyWatchersStats {
    activePermitCount: number | undefined;
    permitCount: number | undefined;
    wid: string | undefined;
    chainType: string | undefined;
    address: Address | undefined;
}
export declare class WatcherPerformanceAddressStat {
    address: Address | undefined;
    reports: number | undefined;
}
export declare class WatchersPerformanceStats {
    watcherPerformances: Record<string, Record<string, WatcherPerformanceAddressStat[]>> | undefined;
}
export declare class ChartDataSet {
    label: string;
    data: ChartPoint[];
    backgroundColor: string;
    pointBackgroundColor: string;
    borderColor: string;
    borderWidth: number;
    borderSkipped: boolean;
    constructor(chartColor: string);
}
export declare class ChainPerfChartDataSet {
    label: string;
    data: {
        x: string;
        y: number;
    }[];
    backgroundColor: string;
    pointBackgroundColor: string;
    borderColor: string;
    borderWidth: number;
    borderSkipped: boolean;
    constructor(chartColor: string);
}
export declare class ChartPoint {
    x: Date;
    y: number;
    constructor(x: Date, y: number);
}
export declare class ChartPerformance {
    address: string;
    addressForDisplay: string;
    chart: ChartPoint[];
    chainType: string | null;
    color: string;
    constructor(address: string, addressForDisplay: string, chart: ChartPoint[], color: string, chainType: string | null);
}
export declare class ChainChartPerformance {
    address: string;
    addressForDisplay: string;
    chart: number;
    chainType: string | null;
    color: string;
    constructor(address: string, addressForDisplay: string, chart: number, color: string, chainType: string | null);
}
export interface MessageEventData {
    type: string;
    data: string;
}
export interface TransactionItem {
    timestamp: string;
    inputs: Input[];
    outputs: Output[];
    id: string;
}
export interface FetchTransactionsResponse {
    transactions: TransactionItem[];
    items: TransactionItem[];
    total: number;
}
export interface DownloadStatus {
    address: string;
    Address: string;
    status: string;
    lastDownloadDate: Date | undefined;
}
export interface PerfTx {
    id: string;
    timestamp: string;
    chainType?: string;
    amount: number;
    decimals?: number;
}
export interface OpenBoxes {
    address: string;
    openBoxesJson: unknown;
}
export interface PermitTx {
    id: string;
    date: Date;
    boxId: string;
    assets: Asset[];
    address: string;
    chainType?: string;
    wid: string;
    transactionId: string;
    watchedBridgeAmount?: number;
    transactionHash: string | null;
}
export interface PermitInfo {
    lockedRSN: number;
    activeLockedRSN: number;
    address: string;
    wid: string;
    chainType: ChainType;
    permitCount: number;
    activePermitCount: number;
}
export interface DbInput {
    outputAddress: string;
    inputDate: Date;
    boxId: string;
    assets: Asset[];
    address?: string;
    chainType?: string;
}
export interface Output {
    boxId: string;
    outputDate: Date;
    assets: Asset[];
    address: string;
    additionalRegisters: AdditionalRegisters;
}
export interface AdditionalRegisters {
    R0: Register | null;
    R1: Register | null;
    R2: Register | null;
    R3: Register | null;
    R4: Register | null;
    R5: Register | null;
    R6: Register | null;
    R7: Register | null;
    R8: Register | null;
    R9: Register | null;
}
export declare function initializeTransactionRegisters(transactions: TransactionItem[]): TransactionItem[];
export declare class Register {
    decodedValue: SConstant | null | undefined;
    constructor(serializedValue?: string | null);
    serializedValue: string | null;
    get value(): SConstant | null;
    private deserialize;
}
export declare function createChainNumber(): Record<string, number | undefined>;
export declare class WatchersAmounts {
    ergCollateral: number | undefined;
    permitValue: number | undefined;
    rsnCollateral: number | undefined;
    totalLocked: number | undefined;
    totalLockedERG: number | undefined;
    totalLockedRSN: number | undefined;
    watcherValue: number | undefined;
}
export declare class WatchersStats {
    activePermitCount: Record<string, number | undefined>;
    bulkPermitCount: Record<string, number | undefined>;
    chainLockedERG: Record<string, number | undefined>;
    chainLockedRSN: Record<string, number | undefined>;
    chainPermitCount: Record<string, number | undefined>;
    chainWatcherCount: Record<string, number | undefined>;
    permitCost: Record<string, number>;
    totalActivePermitCount: number | undefined;
    totalLockedERG: number | undefined;
    totalLockedRSN: number | undefined;
    totalPermitCount: number | undefined;
    totalWatcherCount: number | undefined;
    triggerPermitCount: Record<string, number | undefined>;
    watcherCollateralERG: Record<string, number>;
    watcherCollateralRSN: Record<string, number>;
    watchersAmountsPerCurrency: Record<string, WatchersAmounts>;
}
