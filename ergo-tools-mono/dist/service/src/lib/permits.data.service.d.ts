import { IStorageService } from "./constants";
import { DataService } from "./data.service";
import { PermitTx, TransactionItem, Asset } from "./models";
import { MyWatcherDataService } from "./mywatcher.data.service";
import { PriceService } from "./price.service";
export declare class PermitsDataService extends DataService<PermitTx> {
    private storeName;
    private maxDownloadDateDifference;
    private eventUtils;
    getData(): Promise<PermitTx[] | null>;
    getExistingData(transaction: TransactionItem, address: string): Promise<PermitTx | null>;
    constructor(db: IStorageService, priceService: PriceService, storeName?: string, maxDownloadDateDifference?: number);
    createUniqueId(boxId: string, transactionId: string, address: string): string;
    private createPermitTx;
    getDataType(): string;
    getMaxDownloadDateDifference(): number;
    private getWatcherPermits;
    downloadOpenBoxes(chainType: string): Promise<void>;
    saveOpenBoxes(address: string, openBoxesJson: string): Promise<void>;
    getOpenBoxesMap(): Promise<Record<string, string | null> | null>;
    shouldAddInputToDb(address: string, assets: Asset[], item: TransactionItem): boolean;
    shouldAddOutputToDb(address: string): boolean;
    getAdressPermits(activeOnly: boolean, frommonth?: number | null, fromyear?: number | null, tomonth?: number | null, toyear?: number | null, addresses?: string[] | null): Promise<PermitTx[]>;
    addData(address: string, transactions: TransactionItem[]): Promise<void>;
    purgeData(): Promise<void>;
    getSortedPermits(): Promise<PermitTx[]>;
}
export declare const GetWatcherDataService: (permitsDataService: PermitsDataService) => MyWatcherDataService;
