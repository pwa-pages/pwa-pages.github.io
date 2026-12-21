import { ChainType, getChainTypes } from "./chain.service";
import { getPermitCost, rs_WatcherCollateralERG, rs_WatcherCollateralRSN, Currency } from "./constants";
import { SConstant } from '@fleet-sdk/serializer';

import tokensMap from './rosen/tokensMap.json';



export interface RosenChainToken {
  tokenId: string;
  name: string;
  decimals: number;
  type: string;
  residency: string;
  extra: Record<string, unknown>;
}

export type RosenTokenSet = Partial<
  Record<string, RosenChainToken>
>;

const tokens: RosenTokenSet[] = tokensMap.tokens;
const chainTypeByName = new Map(
  Object.values(ChainType).map((chainType) => [chainType.toLowerCase(), chainType]),
);
const rosenChainTypeByName = new Map<string, ChainType>();

for (const tokenSet of tokens) {
  for (const chainName of Object.keys(tokenSet)) {
    const normalizedName = chainName.toLowerCase();
    const chainType =
      chainTypeByName.get(normalizedName) ??
      (normalizedName === 'bitcoin-runes' ? ChainType.Runes : undefined);
    if (chainType) {
      rosenChainTypeByName.set(normalizedName, chainType);
    }
  }
}

export function getChainTypeForRosenChain(chain: string): ChainType {
  const normalizedName = chain.toLowerCase();
  const chainType =
    rosenChainTypeByName.get(normalizedName) ?? chainTypeByName.get(normalizedName);
  if (!chainType) {
    throw new Error(`Unknown Rosen chain "${chain}"`);
  }
  return chainType;
}

export function findRosenToken(
  chain: string,
  tokenId: string
): RosenTokenSet | undefined {
  return tokens.find(
    tokenSet => tokenSet[chain]?.tokenId === tokenId
  );
}

export function getSignificantDecimals(
  chain: string,
  tokenId: string
): number | undefined {
  const tokenSet = findRosenToken(chain, tokenId);

  if (!tokenSet) {
    return undefined;
  }

  const decimals = Object.values(tokenSet)
    .filter(
      (token): token is RosenChainToken =>
        token !== undefined
    )
    .map(token => token.decimals);

  return decimals.length > 0
    ? Math.min(...decimals)
    : undefined;
}

export function findNativeToken(
  chain: string,
  tokenId: string
): RosenChainToken | undefined {
  const tokenSet = findRosenToken(chain, tokenId);

  if (!tokenSet) {
    return undefined;
  }

  return Object.values(tokenSet).find(
    token => token?.residency === 'native'
  );
}

export function normalizeRosenAmount(
  amount: number,
  chain: string,
  tokenId: string
): number {
  const decimals = getSignificantDecimals(chain, tokenId);

  return decimals === undefined
    ? NaN
    : amount / 10 ** decimals;
}

export enum EventType {
  StartFullDownload = 'StartFullDownload',
  EndFullDownload = 'EndFullDownload',
  RefreshInputs = 'RefreshInputs',
  InputsChanged = 'InputsChanged',
  ChainPerfChartChanged = 'PerfChartChanged',
  SwipeActivated = 'SwipeActivated',
  SwipeDeActivated = 'SwipeDeActivated',
  SwipeVertical = 'SwipeVertical',
  StatisticsRequested = 'StatisticsRequested',
  MyWatcherStatsRequested = 'MyWatcherStatsRequested',
  ReportsRequested = 'ReportsRequested',
  AllWatchersDataRequested = 'AllWatchersDataRequested',
  RequestInputsDownload = 'RequestInputsDownload',
  WatcherStatsRequested = 'WatcherStatsRequested',
  SettingsScreenLoaded = 'SettingsScreenLoaded',
  ChainPerformanceRequested = 'ChainPerformanceRequested',
  AddressChartChanged = 'AddressChartChanged',
  WindowResized = 'WindowResized',
  VersionUpdated = 'VersionUpdated',
  WatchersStatsChanged = 'WatchersStatsChanged',
  PermitsStatsChanged = 'PermitsStatsChanged',
  ChainPerformanceChartsChanged = 'ChainPerformanceChartsChanged',
  PerformanceChartsChanged = 'PerformanceChartsChanged',
  StatisticsChartChanged = 'StatisticsChartChanged',
  PermitsChanged = 'PermitsChanged',
  RefreshPermits = 'RefreshPermits',
  AddressPermitsDownloaded = 'AddressPermitsDownloaded',
  ReportsChanged = 'ReportsChanged',
  AllReportsDataAvailable = 'ALLReportsDataAvailable',
  AllEventsAvailable = 'AllEventsAvaialble',
  MyWatcherStatsRequestFinished = "MyWatcherStatsRequestFinished",
  EventsRequested = "EventsRequested",
  EventsChanged = "EventsChanged"
}

export class Address {
  address: string;
  Address: string;
  active = true;
  chainType: string | null | undefined;
  smallAddressForDisplay: string;
  largeAddressForDisplay: string;
  ownAddress?: boolean;

  constructor(
    address: string,
    chainType: string | null | undefined,
    active = true,
    ownAddress: boolean = false,
  ) {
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

export class Asset {
  amount: number;
  name: string;
  decimals: number;
  type: string;
  tokenId: string | null;

  constructor(
    amount: number,
    name: string,
    decimals: number,
    type: string,
    tokenId: string | null,
  ) {
    this.amount = amount;
    this.name = name;
    this.decimals = decimals;
    this.type = type;
    this.tokenId = tokenId
  }
}

export enum EventStatus {
  Processing = 'Processing',
  Completed = 'Completed'
}

export class Event {
  constructor(
    public sourceChain: ChainType | null,
    public destinationChain: ChainType | null,
    public sourceAddress: string | null,
    public destinationAddress: string | null,
    public amount: number | null,
    public bridgeFee: number | null,
    public sourceTokenId: string | null,
    public destinationTokenId: string | null,
    public networkFee: number | null,
    public id: string | null,
    public amountUSD: number | null,
    public amountEUR: number | null,
    public date: Date,
    public tokenName: string | undefined | null,
    public status: EventStatus
  ) { }
}


export class Input {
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

  constructor(
    inputDate: Date,
    address: string,
    outputCreatedAt: number,
    assets: Asset[],
    outputAddress: string,
    boxId: string,
    accumulatedAmount?: number,
    amount?: number,
    chainType?: string | null,
  ) {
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

export class Token {
  constructor(
    public tokenId: string,
    public amount: number,
    public decimals: number,
    public name: string,
    public tokenType: string,
  ) { }
}



export class WatcherInfo {
  constructor(public tokens: Token[]) { }
}

export class MyWatchersStats {
  activePermitCount: number | undefined;
  permitCount: number | undefined;
  wid: string | undefined;
  chainType: string | undefined;
  address: Address | undefined;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export class WatcherPerformanceAddressStat {
  address: Address | undefined;
  reports: number | undefined;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export class WatchersPerformanceStats {
  watcherPerformances:
    | Record<string, Record<string, WatcherPerformanceAddressStat[]>>
    | undefined;
}

export class ChartDataSet {
  label: string;
  data: ChartPoint[];
  backgroundColor: string;
  pointBackgroundColor: string;
  borderColor: string;
  borderWidth: number;
  borderSkipped: boolean;

  constructor(chartColor: string) {
    this.label = '';
    this.data = [];
    this.backgroundColor = chartColor;
    this.pointBackgroundColor = chartColor;
    this.borderColor = chartColor;
    this.borderWidth = 0;
    this.borderSkipped = false;
  }
}

export class ChainPerfChartDataSet {
  label: string;
  data: { x: string; y: number }[];
  backgroundColor: string;
  pointBackgroundColor: string;
  borderColor: string;
  borderWidth: number;
  borderSkipped: boolean;

  constructor(chartColor: string) {
    this.label = '';
    this.data = [];
    this.backgroundColor = chartColor;
    this.pointBackgroundColor = chartColor;
    this.borderColor = chartColor;
    this.borderWidth = 0;
    this.borderSkipped = false;
  }
}

export class ChartPoint {
  x: Date;
  y: number;

  constructor(x: Date, y: number) {
    this.x = x;
    this.y = y;
  }
}

export class ChartPerformance {
  address: string;
  addressForDisplay: string;
  chart: ChartPoint[];
  chainType: string | null;
  color: string;

  constructor(
    address: string,
    addressForDisplay: string,
    chart: ChartPoint[],
    color: string,
    chainType: string | null,
  ) {
    this.address = address;
    this.addressForDisplay = addressForDisplay;
    this.chart = chart;
    this.chainType = chainType;
    this.color = color;
  }
}

export class ChainChartPerformance {
  address: string;
  addressForDisplay: string;
  chart: number;
  chainType: string | null;
  color: string;

  constructor(
    address: string,
    addressForDisplay: string,
    chart: number,
    color: string,
    chainType: string | null,
  ) {
    this.address = address;
    this.addressForDisplay = addressForDisplay;
    this.chart = chart;
    this.chainType = chainType;
    this.color = color;
  }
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

// eslint-disable-next-line @typescript-eslint/no-unused-vars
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

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export interface PermitInfo {
  lockedRSN: number;
  activeLockedRSN: number;
  address: string;
  wid: string;
  chainType: ChainType;
  permitCount: number;
  activePermitCount: number;
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export interface DbInput {
  outputAddress: string;
  inputDate: Date;
  boxId: string;
  assets: Asset[];
  address?: string;
  chainType?: string;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export interface Output {
  boxId: string;
  outputDate: Date;
  assets: Asset[];
  address: string;
  additionalRegisters: AdditionalRegisters;
}

export interface AdditionalRegisters {
  R0: Register | null,
  R1: Register | null,
  R2: Register | null,
  R3: Register | null,
  R4: Register | null,
  R5: Register | null,
  R6: Register | null,
  R7: Register | null,
  R8: Register | null,
  R9: Register | null
}

export function initializeTransactionRegisters(
  transactions: TransactionItem[]
): TransactionItem[] {

  for (const tx of transactions) {
    for (const box of [...tx.inputs, ...tx.outputs]) {
      const registers = box.additionalRegisters;

      if (!registers) continue;

      for (const key of Object.keys(registers)) {
        const id = key as keyof AdditionalRegisters;
        const register = registers[id];

        if (typeof register === 'string') {
          registers[id] = new Register(register);
        } else if (register && !(register instanceof Register)) {
          registers[id] = new Register(
            (register as Register).serializedValue
          );
        }
      }
    }
  }

  return transactions;
}

export class Register {
  decodedValue: SConstant | null | undefined = undefined;
  constructor(serializedValue: string | null = null) {
    this.serializedValue = serializedValue;

  }
  serializedValue: string | null = null;

  public get value(): SConstant | null {
    if (this.decodedValue === undefined) {
      this.decodedValue = this.deserialize();
    }

    return this.decodedValue;
  }

  private deserialize(): SConstant | null {
    if (!this.serializedValue) {
      return null;
    }

    return SConstant.from(this.serializedValue);
  }
}

export function createChainNumber(): Record<string, number | undefined> {
  return Object.fromEntries(
    getChainTypes().map((key) => [key, undefined]),
  ) as Record<string, number | undefined>;
}

function createChainNumberMap(
  getValue: (chainType: string) => number,
): Record<string, number> {
  return Object.fromEntries(
    getChainTypes().map((chainType) => [chainType, getValue(chainType)]),
  ) as Record<string, number>;
}

export class WatchersAmounts {
  ergCollateral: number | undefined;
  permitValue: number | undefined;
  rsnCollateral: number | undefined;
  totalLocked: number | undefined;
  totalLockedERG: number | undefined;
  totalLockedRSN: number | undefined;
  watcherValue: number | undefined;
}

export class WatchersStats {
  activePermitCount = createChainNumber();
  bulkPermitCount = createChainNumber();
  chainLockedERG = createChainNumber();
  chainLockedRSN = createChainNumber();
  chainPermitCount = createChainNumber();
  chainWatcherCount = createChainNumber();
  permitCost = createChainNumberMap((chainType) => getPermitCost(chainType as ChainType));
  totalActivePermitCount: number | undefined;
  totalLockedERG: number | undefined;
  totalLockedRSN: number | undefined;
  totalPermitCount: number | undefined;
  totalWatcherCount: number | undefined;
  triggerPermitCount = createChainNumber();
  watcherCollateralERG = createChainNumberMap(rs_WatcherCollateralERG);
  watcherCollateralRSN = createChainNumberMap(rs_WatcherCollateralRSN);


  watchersAmountsPerCurrency: Record<string, WatchersAmounts> =
    Object.fromEntries(
      Object.values(Currency).map((currency) => [
        currency,
        new WatchersAmounts(),
      ]),
    ) as Record<string, WatchersAmounts>;
}
