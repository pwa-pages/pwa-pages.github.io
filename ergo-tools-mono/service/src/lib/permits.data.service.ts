import { ChainType, permitTriggerAddresses, permitBulkAddresses, rewardAddresses, rwtTokenIds, getChainTypeForPermitTriggerAddress, getChainTypeForPermitAddress } from "./chain.service";
import { IStorageService, rs_ActivePermitTxStoreName, rs_OpenBoxesStoreName, rs_FullDownloadsBatchSize } from "./constants";
import { DataService } from "./data.service";
import { PermitTx, TransactionItem, Asset, OpenBoxes, Output, Input, EventStatus } from "./models";
import { MyWatcherDataService } from "./mywatcher.data.service";
import { EventUtils, initializeInputRegisters } from "./utils";


// eslint-disable-next-line @typescript-eslint/no-unused-vars
export class PermitsDataService extends DataService<PermitTx> {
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
  constructor(db: IStorageService, private readonly eventUtils: EventUtils, private storeName = rs_ActivePermitTxStoreName, private maxDownloadDateDifference: number = 204800000) {
    super(db);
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
    chainType: ChainType
  ): Promise<PermitTx> {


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


    return {
      id: this.createUniqueId(boxId, transactionId, transactionAddress),
      address: input.address,
      date: date,
      boxId,
      assets: input.assets || [],
      wid: '',
      chainType,
      transactionId,
      event: null,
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
    openBoxesJson: unknown
  ): Promise<void> {


    const boxes: OpenBoxes = {
      address: address,
      openBoxesJson: openBoxesJson,
    };

    await this.storageService.addData<unknown>(rs_OpenBoxesStoreName, [boxes] as unknown[]);
  }

  async getOpenBoxesMap(): Promise<Record<string, Input[] | null>> {
    const openBoxesMap: Record<string, Input[] | null> = {};

    const boxes = await this.storageService.getData<OpenBoxes>(
      rs_OpenBoxesStoreName
    );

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
        openBoxesMap["bulk_address_" + chainType] = matchingBoxes
          ? matchingBoxes.flatMap((box) => this.parseOpenBoxes(box.openBoxesJson))
          : null;
      }
    }

    for (const inputs of Object.values(openBoxesMap)) {
      if (inputs) initializeInputRegisters(inputs);
    }

    return openBoxesMap;
  }
  private parseOpenBoxes(openBoxesJson: unknown): Input[] {
    const parsed: unknown = typeof openBoxesJson === "string"
      ? JSON.parse(openBoxesJson)
      : openBoxesJson;

    let items: unknown;

    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (typeof parsed === "object" && parsed !== null && "items" in parsed) {
      items = parsed.items;
    } else {
      throw new Error("Open boxes payload must be an array or contain an items array");
    }

    if (!Array.isArray(items)) {
      throw new Error("Open boxes payload items must be an array");
    }

    return items.map((item: unknown, index: number) => {
      if (
        typeof item !== "object" ||
        item === null ||
        !("boxId" in item) ||
        typeof item.boxId !== "string"
      ) {
        throw new Error(`Open boxes payload item ${index} has no valid boxId`);
      }

      return item as Input;
    });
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
    activeOnly: boolean, matchAnyAddress: boolean = false, frommonth: number | null = null, fromyear: number | null = null, tomonth: number | null = null, toyear: number | null = null, addresses: string[] | null = null,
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


      if (!matchAnyAddress && activeOnly && (!addressSet || !addressSet.has(permit.address))) continue;
      if (
        permit.address.startsWith("trigger_address_") ||
        permit.address.startsWith("bulk_address_") ||
        permit.address.startsWith("reward_address_")
      ) continue;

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
                if (openBoxes?.some((input) => input.boxId === bulk.boxId) && !addedBoxIds.has(bulk.boxId)) {
                  matches = true;
 
                  var i = 
                  (openBoxesMap?.[bulk.address])?.find((input) =>
                    input.boxId === bulk.boxId,
                  );
                  const register = i?.additionalRegisters?.R5;

                  if (register) {

                    const event = await this.eventUtils.getEvent(
                      register,
                      bulk.boxId,
                      output.boxId,
                      new Date(output.date || Date.now()),
                      EventStatus.Processing
                    );

                    permit.event = event;
                  }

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
      if (!resolution.resolved || resolution.matches){
        /*
        if(!permit.event){
          permit.event = new Event(
            permit.chainType,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            permit.transactionId,
            null,
            null,
            new Date(permit.date || Date.now()),
            null,
            EventStatus.Processing
          );
        }*/
        addPermit(permit);
      } 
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
          getChainTypeForPermitTriggerAddress(address) as ChainType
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
            getChainTypeForPermitAddress(address) as ChainType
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
}

export const GetWatcherDataService = (
  permitsDataService: PermitsDataService
): MyWatcherDataService => {
  return new MyWatcherDataService(permitsDataService);
};
