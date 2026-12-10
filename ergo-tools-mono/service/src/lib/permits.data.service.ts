import { ChainType, permitTriggerAddresses, permitBulkAddresses, rewardAddresses, rwtTokenIds, getChainTypeForPermitTriggerAddress, getChainTypeForPermitAddress } from "./chain.service";
import { IStorageService, rs_ActivePermitTxStoreName, rs_OpenBoxesStoreName, rs_FullDownloadsBatchSize } from "./constants";
import { DataService } from "./data.service";
import { PermitTx, TransactionItem, Asset, OpenBoxes, Output, Input } from "./models";
import { MyWatcherDataService } from "./mywatcher.data.service";
import { PriceService } from "./price.service";
import { EventUtils } from "./utils";


// eslint-disable-next-line @typescript-eslint/no-unused-vars
export class PermitsDataService extends DataService<PermitTx> {
  private eventUtils: EventUtils;
  override getData(): Promise<PermitTx[] | null> {
    return this.storageService.getData<PermitTx>(this.storeName);
  }
  override async getExistingData(
    transaction: TransactionItem,
    address: string,
  ): Promise<PermitTx | null> {

    for (const input of transaction.inputs) {
      if (input.boxId) {
        const data = await this.storageService.getDataById<PermitTx>(
          this.storeName, this.createUniqueId(input.boxId, transaction.id, address)
        );
        if (data) {
          return data;
        }
      }
    }

    for (const output of transaction.outputs) {
      if (output.boxId) {
        const data = await this.storageService.getDataById<PermitTx>(
          this.storeName, this.createUniqueId(output.boxId, transaction.id, address)
        );
        if (data) {
          return data;
        }
      }
    }

    return null;
  }
  constructor(db: IStorageService, priceService: PriceService,  private storeName = rs_ActivePermitTxStoreName, private maxDownloadDateDifference: number = 204800000) {
    super(db);
    this.eventUtils = new EventUtils(priceService);
  }
  createUniqueId(
    boxId: string,
    transactionId: string,
    address: string,
  ): string {
    const str = `${transactionId}_${boxId}_${address}`;
    let hash = 0,
      i,
      chr;
    for (i = 0; i < str.length; i++) {
      chr = str.charCodeAt(i);
      hash = (hash << 5) - hash + chr;
      hash |= 0;
    }
    return hash.toString();
  }

  private async createPermitTx(
    boxId: string,
    transactionId: string,
    transactionAddress: string,
    input: Input | Output,
    date: Date,
    chainType: ChainType,
  ): Promise<PermitTx>  {


    for (const [key, triggerAddress] of Object.entries(permitTriggerAddresses)) {
      if (triggerAddress === input.address) {
        input.address = `trigger_address_${key}`;
        break;
      }
    }

    for (const [key, bulkAddress] of Object.entries(permitBulkAddresses)) {
      if (bulkAddress === input.address) {
        input.address = `bulk_address_${key}`;
        break;
      }
    }

    for (const [key, rewardAddress] of Object.entries(rewardAddresses)) {
      if (rewardAddress === input.address) {
        input.address = `reward_address_${key}`;
        break;
      }
    }

    const register =  input.additionalRegisters?.R5;
    var event = null;
    
    if(register) {
      event = await this.eventUtils.getEvent(
        register,
        transactionId,
        boxId,
        date,
      );
    }

    return {
      id: this.createUniqueId(boxId, transactionId, transactionAddress),
      address: input.address,
      date: date,
      boxId,
      assets: input.assets || [],
      wid: '',
      chainType,
      transactionId,
      watchedBridgeAmount: event?.amount
    };
  }

  getDataType(): string {
    return 'activepermit';
  }

  override getMaxDownloadDateDifference(): number {
    return this.maxDownloadDateDifference;
  }

  private async getWatcherPermits(): Promise<PermitTx[]> {
    const permitsPromise = this.storageService.getData<PermitTx>(this.storeName);

    try {
      const permits = await permitsPromise;



      permits.forEach((permit: PermitTx) => {
        permit.assets = permit.assets.filter(
          (asset: Asset) => asset.tokenId != null && asset.tokenId in rwtTokenIds,
        );
      });
      permits.sort((a, b) => b.date.getTime() - a.date.getTime());

      return permits;
    } catch (error) {
      console.error(error);
      return [];
    }
  }

  async downloadOpenBoxes(chainType: string) {
    let addresses: string[] = [];

    Object.entries(permitBulkAddresses).forEach(([key, address]) => {
      if (key === chainType && address != null) {
        addresses.push(address);
      }
    });

    const downloadPromises: Promise<void>[] = addresses.map(async (address) => {
      let url =
        'https://api.ergoplatform.com/api/v1/boxes/unspent/byAddress/' +
        address;

      const response: Response = await fetch(url);
      if (!response.ok)
        throw new Error(`Server returned code: ${response.status}`);

      await this.saveOpenBoxes(address, await response.json());
    });

    await Promise.all(downloadPromises);
  }

  async saveOpenBoxes(
    address: string,
    openBoxesJson: string
  ): Promise<void> {


    const boxes: OpenBoxes = {
      address: address,
      openBoxesJson: openBoxesJson,
    };

    await this.storageService.addData<unknown>(rs_OpenBoxesStoreName, [boxes] as unknown[]);
  }

  async getOpenBoxesMap(
  ): Promise<Record<string, string | null> | null> {
    const openBoxesMap: Record<string, string | null> = {};


    const boxes = await this.storageService.getData<OpenBoxes>(rs_OpenBoxesStoreName);
    const boxesByAddress = new Map<string, OpenBoxes[]>();
    for (const box of boxes) {
      const matchingBoxes = boxesByAddress.get(box.address);
      if (matchingBoxes) {
        matchingBoxes.push(box);
      } else {
        boxesByAddress.set(box.address, [box]);
      }
    }
    for (const [chainType, address] of Object.entries(permitBulkAddresses)) {
      if (address) {
        const matchingBoxes = boxesByAddress.get(address);
        openBoxesMap["bulk_address_" + chainType] = matchingBoxes ? JSON.stringify(matchingBoxes) : null;
      }
    }
    return openBoxesMap;
  }

  shouldAddInputToDb(address: string, assets: Asset[], item: TransactionItem): boolean {

    if (Object.values(permitTriggerAddresses).includes(address)) {
      return true;
    }

    if (address != null && address.length <= 100 && assets.length > 0) {
      if (item.outputs.some((output: Output) => Object.values(permitBulkAddresses).includes(output.address))) { return false; }
      return true;
    }

    return false;
  }

  shouldAddOutputToDb(address: string): boolean {
    return (
      Object.values(permitBulkAddresses).includes(address) ||
      Object.values(permitTriggerAddresses).includes(address) ||
      Object.values(rewardAddresses).includes(address)
    );
  }

  public async getAdressPermits(
    activeOnly: boolean, frommonth: number | null = null, fromyear: number | null = null, tomonth: number | null = null, toyear: number | null = null, addresses: string[] | null = null,
  ): Promise<PermitTx[]> {
    const permits = await this.getWatcherPermits();


    const openBoxesMap = activeOnly ? await this.getOpenBoxesMap() : null;
    const addressSet = addresses != null && addresses.length > 0 ? new Set(addresses) : null;
    const triggerAddresses = new Set(Object.values(permitTriggerAddresses));
    const bulkAddresses = new Set(Object.values(permitBulkAddresses));
    const triggerOutputsByTxId = new Map<string, PermitTx[]>();
    const bulkByTxId = new Map<string, PermitTx[]>();
    const boxIdMap = new Map<string, PermitTx[]>();

    for (const permit of permits) {
      const boxPermits = boxIdMap.get(permit.boxId);
      if (boxPermits) boxPermits.push(permit);
      else boxIdMap.set(permit.boxId, [permit]);

      if (triggerAddresses.has(permit.address) || permit.address.startsWith("trigger_address")) {
        const outputs = triggerOutputsByTxId.get(permit.transactionId);
        if (outputs) outputs.push(permit);
        else triggerOutputsByTxId.set(permit.transactionId, [permit]);
      }
      if (bulkAddresses.has(permit.address) || permit.address.startsWith("bulk_address_")) {
        const bulk = bulkByTxId.get(permit.transactionId);
        if (bulk) bulk.push(permit);
        else bulkByTxId.set(permit.transactionId, [permit]);
      }
    }

    const filterDates = frommonth != null && fromyear != null && tomonth != null && toyear != null;
    const bulkMatchesDate = (bulk: PermitTx): boolean => {
      if (!filterDates) return true;
      const date = new Date(bulk.date);
      const year = date.getFullYear();
      const month = date.getMonth() + 1;
      return (year > fromyear || (year === fromyear && month >= frommonth)) &&
        (year < toyear || (year === toyear && month <= tomonth));
    };

    const result: PermitTx[] = [];
    const seen = new Set<string>();
    // The original active-mode check sees entries before final deduplication.
    const addedBoxIds = new Set<string>();
    const addPermit = (permit: PermitTx) => {
      if (activeOnly) addedBoxIds.add(permit.boxId);
      const key = `${permit.transactionId}:${permit.address}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push(permit);
      }
    };

    // In inactive mode resolution depends only on the transaction, not the permit.
    const resolutionByTxId = new Map<string, { resolved: boolean; matches: boolean }>();
    for (const permit of permits) {
      if (activeOnly && (!addressSet || !addressSet.has(permit.address))) continue;
      if (permit.address.startsWith("trigger_address")) continue;

      let resolution = activeOnly ? undefined : resolutionByTxId.get(permit.transactionId);
      if (!resolution) {
        let resolved = false;
        let matches = false;
        const outputs = triggerOutputsByTxId.get(permit.transactionId) ?? [];
        search: for (const output of outputs) {
          const boxPermits = boxIdMap.get(output.boxId);
          if (!boxPermits || boxPermits.length < 2) continue;
          resolved = true;
          for (const linkedPermit of boxPermits) {
            const bulkPermits = bulkByTxId.get(linkedPermit.transactionId) ?? [];
            for (const bulk of bulkPermits) {
              if (activeOnly) {
                const openBoxes = openBoxesMap?.[bulk.address];
                if (openBoxes && openBoxes.indexOf(bulk.boxId) !== -1 && !addedBoxIds.has(bulk.boxId)) {
                  matches = true;
                  break search;
                }
              } else if (bulkMatchesDate(bulk)) {
                matches = true;
                break search;
              }
            }
          }
        }
        resolution = { resolved, matches };
        if (!activeOnly) resolutionByTxId.set(permit.transactionId, resolution);
      }
      if (!resolution.resolved || resolution.matches) addPermit(permit);
    }

    return result;
  }

  async addData(
    address: string,
    transactions: TransactionItem[]
  ): Promise<void> {

    const tempData: PermitTx[] = [];
    const now = Date.now();
    let maxDiff = this.getMaxDownloadDateDifference();

    transactions.forEach((item: TransactionItem) => {
      item.inputs.forEach(async (input: Input) => {
        if (this.shouldAddInputToDb(input.address, input.assets, item) === false) {
          return;
        }
        input.inputDate = new Date(item.timestamp);

        input.assets = input.assets.filter(
          (a) => a.tokenId != null && a.tokenId in rwtTokenIds,
        );

        const permitTx = await this.createPermitTx(
          input.boxId,
          item.id,
          address,
          input,
          input.inputDate,
          getChainTypeForPermitTriggerAddress(address) as ChainType,
        );

        if (permitTx != null && permitTx.date && now - new Date(permitTx.date).getTime() <= maxDiff * 2) {

          tempData.push(permitTx);
        }
      });

      item.outputs.forEach(async (output: Output) => {
        if (this.shouldAddOutputToDb(output.address) === false) {
          return;
        }
        output.outputDate = new Date(item.timestamp);

        output.assets = output.assets.filter(
          (a) => a.tokenId != null && a.tokenId in rwtTokenIds,
        );
        output.assets.forEach((a) => {
          a.amount = -a.amount;
        });

        const permitTx = await this.createPermitTx(
          output.boxId,
          item.id,
          address,
          output,
          output.outputDate,
          getChainTypeForPermitAddress(address) as ChainType,
        );


        if (permitTx != null && permitTx.date && now - new Date(permitTx.date).getTime() <= maxDiff * 2) {
          tempData.push(permitTx);
        }

      });
    });

    await this.storageService.addData(this.storeName, tempData);
  }

  override async purgeData(): Promise<void> {
    let permitTxs = await this.storageService.getData<PermitTx>(this.storeName);
    permitTxs = (await permitTxs).sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
    );

    let permitTx = null;

    if (permitTxs.length >= rs_FullDownloadsBatchSize) {
      permitTx = permitTxs[rs_FullDownloadsBatchSize - 1];
    } else {
      permitTx = permitTxs[permitTxs.length - 1];
    }

    let maxDiff = this.getMaxDownloadDateDifference();
    const now = Date.now();

    if (permitTx != null && now - permitTx.date.getTime() > maxDiff) {
      maxDiff = now - permitTx.date.getTime();
    }

    var purgePermitTxs = [];
    for (const permitTx of permitTxs) {
      if (
        permitTx.date &&
        now - new Date(permitTx.date).getTime() > maxDiff
      ) {
        purgePermitTxs.push(permitTx);
      }
    }

    await this.storageService.deleteData(this.storeName, purgePermitTxs.map(pt => pt.id));

  }


  async getSortedPermits(): Promise<PermitTx[]> {
    const permitsPromise = await this.getWatcherPermits();

    const sortedPermits: PermitTx[] = [];
    console.log('start retrieving permits from database');
    try {
      const permits = await permitsPromise;

      permits.forEach((permitTx: PermitTx) => {
        sortedPermits.push({
          id: permitTx.id,
          date: permitTx.date,
          address: permitTx.address,
          assets: permitTx.assets,
          wid: permitTx.wid,
          boxId: permitTx.boxId,
          transactionId: permitTx.transactionId,
          chainType:
            (permitTx.chainType as ChainType) ??
            getChainTypeForPermitAddress(permitTx.address),
        });
      });
      console.log(
        'done retrieving permits from database ' + permits.length + ' permits',
      );
      return await new Promise<PermitTx[]>((resolve) => {
        resolve(sortedPermits);
      });
    } catch (error) {
      console.error(error);
      return sortedPermits;
    }
  }
}

export const GetWatcherDataService = (
  permitsDataService: PermitsDataService
): MyWatcherDataService => {
  return new MyWatcherDataService(permitsDataService);
};
