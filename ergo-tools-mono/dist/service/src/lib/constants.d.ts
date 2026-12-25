import { ChainType } from "./chain.service";
export declare const rs_DbName = "rosenDatabase_1.1.5";
export declare const rs_DbVersion = 57;
export declare const rs_DownloadStoreName = "downloads";
export declare const rs_InputsStoreName = "inputBoxes";
export declare const rs_PerfTxStoreName = "perfTxs";
export declare const rs_EventStoreName = "events";
export declare const rs_PermitTxStoreName = "permitTxs";
export declare const rs_ActivePermitTxStoreName = "activePermitTxs";
export declare const rs_ReportsStoreName = "reportsStore";
export declare const rs_WatcherReportsStoreName = "watcherReports";
export declare const rs_DownloadStatusStoreName = "downloadStatusStore";
export declare const rs_OpenBoxesStoreName = "openBoxesStore";
export declare const rs_AddressDataStoreName = "addressData";
export declare const rs_InitialNDownloads = 30;
export declare const rs_FullDownloadsBatchSize = 400;
export declare const rs_PerfInitialNDownloads = 10;
export declare const rs_PerfFullDownloadsBatchSize = 40;
export declare const rs_StartFrom: Date;
export declare const rs_Input_Key: string[];
export declare const rs_Download_Key = "url";
export declare const rs_Permit_Key = "id";
export declare const rs_WatcherReports_Key = "chainType";
export declare const rs_ActivePermit_Key = "id";
export declare const rs_PerfTx_Key = "id";
export declare const rs_Event_Key = "id";
export declare const rs_Address_Key = "address";
export declare const getPermitCost: (chainType: ChainType) => number;
export declare const rs_WatcherCollateralRSN: (chainType: string) => number;
export declare const rs_WatcherCollateralERG: (chainType: string) => number;
export declare const rs_ErgoExplorerHost = "api.ergoplatform.com";
export declare const rs_ErgoNodeHost = "https://node-p2p.ergoplatform.com";
export declare enum UrlAction {
    StatisticsTransactions = "statisticsTransactions",
    ChainPerformanceTransactions = "chainPerformanceTransactions",
    WatchersBalance = "watchersBalance",
    PermitTransactions = "permitTransactions",
    PermitTriggerTransactions = "permitTriggerTransactions",
    PermitBulkTransactions = "permitBulkTransactions"
}
export interface UrlConfig {
    isNode: boolean;
    url: string;
}
export declare class UrlConfigSet {
    readonly primary: UrlConfig;
    readonly retry: UrlConfig;
    constructor(primary: UrlConfig, retry?: UrlConfig);
    getUrl(): UrlConfig;
    getRetryUrl(): UrlConfig;
}
export type UrlConfigs = Record<UrlAction, UrlConfigSet>;
export declare const globalUrlConfigs: UrlConfigs;
export declare const rs_RSNTokenId = "8b08cdd5449a9592a9e79711d7d79249d7a03c535d17efaee83e216e80a44c4b";
export declare const rs_eRSNTokenId = "dede2cf5c1a2966453ffec198a9b97b53d281e548903a905519b3525d59cdc3c";
export declare const rs_TokenIdMap: Record<string, string>;
export declare const rs_RSNDecimals = 3;
export interface DateNumberPoint {
    x: Date;
    y: number;
}
export interface IStorageService {
    getData<S>(storeName: string, key?: IDBValidKey): Promise<S[]>;
    getDataById<S>(storeName: string, id: IDBValidKey): Promise<S | null>;
    addData<S>(storeName: string, data: S[], key?: IDBValidKey): Promise<void>;
    deleteData(storeName: string, keys: IDBValidKey | IDBValidKey[]): Promise<void>;
}
export declare enum Period {
    Day = "Day",
    Week = "Week",
    Month = "Month",
    Year = "year",
    All = "All"
}
export declare enum Currency {
    EUR = "EUR",
    USD = "USD",
    ERG = "ERG",
    RSN = "RSN"
}
export declare const watcherStatsEventIdentifier = "watcher-stats";
