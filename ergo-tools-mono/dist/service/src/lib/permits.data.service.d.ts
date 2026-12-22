import { IStorageService } from "./constants";
import { DataService } from "./data.service";
import { PermitTx, TransactionItem, Asset, Input } from "./models";
import { MyWatcherDataService } from "./mywatcher.data.service";
import { EventUtils } from "./utils";
export declare class PermitsDataService extends DataService<PermitTx> {
    private readonly eventUtils;
    private storeName;
    private maxDownloadDateDifference;
    getData(): Promise<PermitTx[] | null>;
    getExistingData(transaction: TransactionItem, address: string): Promise<PermitTx | null>;
    constructor(db: IStorageService, eventUtils: EventUtils, storeName?: string, maxDownloadDateDifference?: number);
    createUniqueId(boxId: string, transactionId: string, address: string): string;
    private createPermitTx;
    getDataType(): string;
    getMaxDownloadDateDifference(): number;
    private getWatcherPermits;
    downloadOpenBoxes(chainType: string): Promise<void>;
    saveOpenBoxes(address: string, openBoxesJson: unknown): Promise<void>;
    getOpenBoxesMap(): Promise<Record<string, Input[] | null>>;
    private parseOpenBoxes;
    shouldAddInputToDb(address: string, assets: Asset[], item: TransactionItem): boolean;
    shouldAddOutputToDb(address: string): boolean;
    getAdressPermits(activeOnly: boolean, matchAnyAddress?: boolean, frommonth?: number | null, fromyear?: number | null, tomonth?: number | null, toyear?: number | null, addresses?: string[] | null): Promise<PermitTx[]>;
    addData(address: string, transactions: TransactionItem[]): Promise<void>;
    purgeData(): Promise<void>;
}
export declare const GetWatcherDataService: (permitsDataService: PermitsDataService) => MyWatcherDataService;
