import { UrlAction, UrlConfig, UrlConfigs } from "./constants";
import { DataService } from "./data.service";
import { DownloadStatusServiceContract } from "./download.status.service";
import { FetchTransactionsResponse } from "./models";
import { EventSender } from "./process.event.service";
export declare class TransactionDownloadService<T> {
    private dataService;
    private eventSender;
    private downloadStatusServiceContract;
    private urlConfigs;
    private static busyCounter;
    private downloadFullSize;
    private downloadInitialSize;
    constructor(downloadFullSize: number, downloadInitialSize: number, dataService: DataService<T>, eventSender: EventSender, downloadStatusServiceContract: DownloadStatusServiceContract | null, urlConfigs: UrlConfigs);
    isBusy(): boolean;
    getUrlConfig: (key: UrlAction) => {
        isNode: boolean;
        url: string;
    };
    getDataService(): DataService<T>;
    fetchTransactions(url: string): Promise<FetchTransactionsResponse>;
    downloadTransactions(address: string, offset: number | undefined, limit: number | undefined, urlConfig: UrlConfig): Promise<FetchTransactionsResponse>;
    downloadForAddresses(urlConfig: UrlConfig, addresses?: string[]): Promise<void>;
    private increaseBusyCounter;
    private decreaseBusyCounter;
    downloadAllForAddress(address: string, offset: number, urlConfig: UrlConfig, callback?: () => Promise<void>): Promise<void>;
    downloadForAddress(address: string, urlConfig: UrlConfig, callback?: () => Promise<void>, options?: {
        throwOnError?: boolean;
    }): Promise<T[] | null>;
}
