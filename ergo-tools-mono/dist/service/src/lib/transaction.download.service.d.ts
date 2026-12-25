import { UrlAction, UrlConfigs, UrlConfigSet } from "./constants";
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
    getUrlConfigs: (key: UrlAction) => UrlConfigSet;
    getDataService(): DataService<T>;
    fetchTransactions(url: string): Promise<FetchTransactionsResponse>;
    downloadTransactions(address: string, offset: number | undefined, limit: number | undefined, urlConfigs: UrlConfigSet): Promise<FetchTransactionsResponse>;
    private downloadTransactionsFromUrl;
    downloadForAddresses(urlConfigs: UrlConfigSet, addresses?: string[]): Promise<void>;
    private increaseBusyCounter;
    private decreaseBusyCounter;
    downloadAllForAddress(address: string, offset: number, urlConfigs: UrlConfigSet, callback?: () => Promise<void>): Promise<void>;
    downloadForAddress(address: string, urlConfigs: UrlConfigSet, callback?: () => Promise<void>, options?: {
        throwOnError?: boolean;
    }): Promise<T[] | null>;
}
