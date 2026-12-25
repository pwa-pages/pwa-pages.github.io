import { rs_AddressDataStoreName, rs_FullDownloadsBatchSize, rs_InitialNDownloads, rs_StartFrom, UrlAction, UrlConfig, UrlConfigs, UrlConfigSet } from "./constants";
import { DataService } from "./data.service";
import { DownloadStatusServiceContract } from "./download.status.service";
import { FetchTransactionsResponse, Address, TransactionItem, EventType } from "./models";
import { EventSender } from "./process.event.service";
import { initializeTransactionRegisters } from "./utils";

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export class TransactionDownloadService<T> {
  private static busyCounter = 0;
  private downloadFullSize = rs_FullDownloadsBatchSize;
  private downloadInitialSize = rs_InitialNDownloads;

  //private static addressDownloadDateMap = new Map<string, Date>();

  constructor(
    downloadFullSize: number,
    downloadInitialSize: number,
    private dataService: DataService<T>,
    private eventSender: EventSender,
    private downloadStatusServiceContract: DownloadStatusServiceContract | null,
    private urlConfigs: UrlConfigs
  ) {
    this.downloadFullSize = downloadFullSize;
    this.downloadInitialSize = downloadInitialSize;
  }

  public isBusy(): boolean {
    return TransactionDownloadService.busyCounter > 0;
  }

  public getUrlConfigs = (key: UrlAction): UrlConfigSet =>
    this.urlConfigs[key];

  public getDataService(): DataService<T> {
    return this.dataService;
  }

  async fetchTransactions(url: string): Promise<FetchTransactionsResponse> {
    try {
      const response: Response = await fetch(url);
      if (!response.ok)
        throw new Error(`Server returned code: ${response.status}`);
      return (await response.json()) as FetchTransactionsResponse;
    } catch (error) {
      console.error(`An error occurred: ${error}`);
      throw error;
    }
  }

  async downloadTransactions(
    address: string,
    offset = 0,
    limit = 500,
    urlConfigs: UrlConfigSet
  ): Promise<FetchTransactionsResponse> {
    try {
      return await this.downloadTransactionsFromUrl(address, offset, limit, urlConfigs.getUrl());
    } catch (error) {
      console.warn('Transaction download failed; retrying with the retry endpoint:', error);
      return await this.downloadTransactionsFromUrl(address, offset, limit, urlConfigs.getRetryUrl());
    }
  }

  private async downloadTransactionsFromUrl(
    address: string,
    offset: number,
    limit: number,
    urlConfig: UrlConfig
  ): Promise<FetchTransactionsResponse> {
    const a = new Address(address, null);
    console.log(`Downloading for address: ${a.largeAddressForDisplay}, offset: ${offset}, size: ${limit}`);

    let data: FetchTransactionsResponse;
    if (urlConfig.isNode) {
      const url = `${urlConfig.url}/blockchain/transaction/byAddress?offset=${offset}&limit=${limit}`;
      const response: Response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain',
        },
        body: address,
      });
      
      if (!response.ok)
        throw new Error(`Server returned code: ${response.status}`);
      data = (await response.json()) as FetchTransactionsResponse;
    } else {
      const baseUrl = /^https?:\/\//i.test(urlConfig.url) ? urlConfig.url : `https://${urlConfig.url}`;
      const url = `${baseUrl}/api/v1/addresses/${address}/transactions?offset=${offset}&limit=${limit}`;
      data = await this.fetchTransactions(url);
    }

    initializeTransactionRegisters(data.items);
    const result: FetchTransactionsResponse = {
      transactions: data.items,
      total: data.total,
      items: [],
    };

    for (const item of data.items) {
      const inputDate: Date = new Date(item.timestamp);
      if (inputDate < rs_StartFrom) {
        return result;
      }
    }

    return result;
  }

  async downloadForAddresses(urlConfigs: UrlConfigSet, addresses?: string[]): Promise<void> {
    console.log('Start downloading for all addresses');

    try {
      if (!addresses) {
        addresses = (await this.dataService.storageService.getData<Address>(rs_AddressDataStoreName) as Address[]).map(a => a.address);
      }

      const downloadPromises: Promise<void>[] = addresses.map(
        async (address: string) => {
          await this.downloadForAddress(address, urlConfigs);
        },
      );

      await Promise.all(downloadPromises);
    } catch (e) {
      console.error('Error downloading for addresses:', e);
    } finally {
      console.log('End downloading for all addresses');
    }
  }



  // Busy Counter
  private increaseBusyCounter(address: string): void {
    if (TransactionDownloadService.busyCounter === 0) {
      this.eventSender?.sendEvent({
        type: EventType.StartFullDownload,
        data: address,
      });
    }
    TransactionDownloadService.busyCounter++;
  }

  private decreaseBusyCounter(address: string): void {
    TransactionDownloadService.busyCounter--;
    var a = new Address(address, null);
    console.log('done for address: ', a.largeAddressForDisplay, ', active downloads left: ', TransactionDownloadService.busyCounter);
    if (TransactionDownloadService.busyCounter === 0) {
      this.eventSender?.sendEvent({
        type: EventType.EndFullDownload,
        data: address,
      });
    }
  }

  // Download All for Address (recursive)
  async downloadAllForAddress(
    address: string,
    offset: number,
    urlConfigs: UrlConfigSet,
    callback?: () => Promise<void>,
  ): Promise<void> {
    this.increaseBusyCounter(address);

    try {
      const result: FetchTransactionsResponse = await this.downloadTransactions(
        address,
        offset,
        this.downloadFullSize + 10,
        urlConfigs,
      );


      if (
        !result.transactions ||
        result.transactions.length === 0 ||
        offset > 100000
      ) {
        await this.downloadStatusServiceContract?.setDownloadStatus(address, 'true');
        return;
      }

      var downloadStatus: string = (await this.downloadStatusServiceContract?.getDownloadStatus(address))?.status || 'false';
      if(downloadStatus === 'true') {
        var existingData = await this.dataService.getExistingData(result.transactions[result.transactions.length - 1], address);

        if(existingData) {
          await this.dataService.allDataAvailable(address);
        }
      }

      await this.dataService.addData(address, result.transactions);
      if (callback) {
        await callback?.();
      }

      //await this.dataService.compressInputs();

      if (
        this.dataService.getMaxDownloadDateDifference() >
        new Date().getTime() -
        new Date(
          result.transactions[result.transactions.length - 1].timestamp,
        ).getTime()
      ) {
        await this.downloadAllForAddress(
          address,
          offset + this.downloadFullSize,
          urlConfigs,
          callback,
        );
      } else {
        await this.downloadStatusServiceContract?.setDownloadStatus(address, 'true');
      }
    } catch (e) {
      throw e;
    } finally {
      this.decreaseBusyCounter(address);

    }
  }

  async downloadForAddress(
    address: string,
    urlConfigs: UrlConfigSet,
    callback?: () => Promise<void>,
    options?: { throwOnError?: boolean },
  ): Promise<T[] | null> {
    this.increaseBusyCounter(address);
    let failed = false;

    try {
      const result: FetchTransactionsResponse = await this.downloadTransactions(
        address,
        0,
        this.downloadInitialSize,
        urlConfigs
      );
      
      const itemsz: number = result.transactions.length;

      let existingData: T | null = null;

      if (itemsz > this.downloadInitialSize / 4) {
        for (
          let i = Math.floor(itemsz / 4);
          i < itemsz - Math.floor(itemsz / 4);
          i++
        ) {
          const item: TransactionItem = result.transactions[i];

          existingData = await this.dataService.getExistingData(item, address);
          if (existingData) {
            break;
          }
        }
      }

      
      await this.dataService.addData(address, result.transactions);

      if (callback) {
        await callback?.();
      }

      var a = new Address(address, null);
      const downloadStatus: string =
        (await this.downloadStatusServiceContract?.getDownloadStatus(address))?.status || 'false';
      if (existingData && downloadStatus === 'true') {
        console.log( 
          `Found existing boxId in db for ${a.largeAddressForDisplay}, no need to download more.`,
        );
        await this.dataService.allDataAvailable(address);
      } else if (itemsz >= this.downloadInitialSize && this.dataService.shouldDownload(new Date(result.transactions[result.transactions.length - 1].timestamp))) {
        await this.downloadStatusServiceContract?.setDownloadStatus(address, 'false');
        
        console.log(`Downloading all tx's for : ${a.largeAddressForDisplay}`);
        await this.downloadAllForAddress(
          address,
          0,
          urlConfigs,
          callback,
        );
        return await this.dataService.getData();
      }
      else{
        await this.dataService.allDataAvailable(address);
      }
    } catch (e) {
      failed = true;
      console.error(e);
      if (options?.throwOnError) {
        throw e;
      }
    } finally {
      this.decreaseBusyCounter(address);
      if (!failed) await this.dataService.purgeData();
    }
    return null;
  }



}


if (typeof window !== 'undefined') {
  (window as any).DownloadService = TransactionDownloadService;
}
