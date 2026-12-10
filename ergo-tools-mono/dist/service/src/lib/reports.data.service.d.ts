import { IStorageService } from "./constants";
import { PermitTx, WatchersPerformanceStats, TransactionItem } from "./models";
import { PermitsDataService } from "./permits.data.service";
import { PriceService } from "./price.service";
import { EventSender } from "./process.event.service";
export declare class ReportsDataService extends PermitsDataService {
    private eventSender;
    private reportsMonthsDownload;
    allDataAvailable(address: string): Promise<void>;
    constructor(db: IStorageService, eventSender: EventSender, reportsMonthsDownload: number, priceService: PriceService, storeName?: string, maxDownloadDateDifference?: number);
    getDataType(): string;
    purgeData(): Promise<void>;
    getWatcherPerformanceByChainTypeFromReports(): Promise<WatchersPerformanceStats>;
    getWatcherPerformanceByChainType(): Promise<WatchersPerformanceStats>;
    getAdressPermitsByChainType(chainType: string, activeOnly: boolean, startMonth: number | null, startYear: number | null, endMonth: number | null, endYear: number | null): Promise<PermitTx[]>;
    addData(address: string, transactions: TransactionItem[]): Promise<void>;
    getMaxDownloadDateDifference(): number;
}
