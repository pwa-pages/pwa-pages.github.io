import { IStorageService } from "./constants";
import { TransactionItem } from "./models";
export declare abstract class DataService<T> {
    storageService: IStorageService;
    db?: IDBDatabase;
    constructor(storageService: IStorageService);
    allDataAvailable(_: string): Promise<void>;
    abstract addData(address: string, transactions: TransactionItem[]): Promise<void>;
    purgeData(): Promise<void>;
    abstract getDataType(): string;
    getMaxDownloadDateDifference(): number;
    shouldDownload(_: Date): boolean;
    abstract getExistingData(transaction: TransactionItem, address: string): Promise<T | null>;
    abstract getData(): Promise<T[] | null>;
}
