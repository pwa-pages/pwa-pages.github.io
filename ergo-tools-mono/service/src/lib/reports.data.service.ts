import { ChainType, getChainTypeForPermitTriggerAddress, permitTriggerAddresses } from "./chain.service";
import { IStorageService, rs_ReportsStoreName, rs_WatcherReportsStoreName } from "./constants";
import { PermitTx, WatchersPerformanceStats, WatcherPerformanceAddressStat, Address, TransactionItem, EventType } from "./models";
import { PermitsDataService } from "./permits.data.service";
import { PriceService } from "./price.service";
import { EventSender } from "./process.event.service";

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export class ReportsDataService extends PermitsDataService {
  override async allDataAvailable(address: string): Promise<void> {
    
    await this.eventSender?.sendEvent({
      type: EventType.AllReportsDataAvailable,
      data: address,
    });
  }

  constructor(db: IStorageService, private eventSender: EventSender, private reportsMonthsDownload: number, priceService: PriceService, storeName = rs_ReportsStoreName, maxDownloadDateDifference: number = 204800000) {
    super(db, priceService, storeName, maxDownloadDateDifference);
  }


  override getDataType(): string {
    return 'report';
  }


  override async purgeData(): Promise<void> {


  }


  async getWatcherPerformanceByChainTypeFromReports(
  ): Promise<WatchersPerformanceStats> {
    const permits = await super.getAdressPermits(false, null, null, null, null);
    const reportCountsByChainTypeAndMonth: Record<string, Record<string, Record<string, number>>> = {};
    const monthFormatter = new Intl.DateTimeFormat('en-US', { month: 'long' });

    permits.forEach((permit: PermitTx) => {
      if (!permit.chainType || !permit.address || Number.isNaN(permit.date.getTime())) {
        return;
      }
      const month = monthFormatter.format(permit.date);

      const monthCounts =
        reportCountsByChainTypeAndMonth[permit.chainType] ??
        (reportCountsByChainTypeAndMonth[permit.chainType] = {});
      const addressCounts = monthCounts[month] ?? (monthCounts[month] = {});

      addressCounts[permit.address] = (addressCounts[permit.address] ?? 0) + 1;
    });

    const watcherPerformanceByChainType: Record<string, Record<string, WatcherPerformanceAddressStat[]>> = {};

    Object.entries(reportCountsByChainTypeAndMonth).forEach(([chain, monthCounts]) => {
      watcherPerformanceByChainType[chain] = {};
      Object.entries(monthCounts).forEach(([month, addressCounts]) => {
        const addressStats = Object.entries(addressCounts)
          .map(([address, reports]) => ({
            address: {
              address,
              chainType: chain
            } as Address,
            reports
          }))
          .sort((a, b) => b.reports - a.reports);

        if (addressStats.length > 0) {
          watcherPerformanceByChainType[chain][month] = addressStats;
        }
      });
    });

    const watcherPerformanceStats: WatchersPerformanceStats = {
      watcherPerformances: watcherPerformanceByChainType
    };
    return watcherPerformanceStats;
  }

  async getWatcherPerformanceByChainType(
  ): Promise<WatchersPerformanceStats> {
    const chainTypes = Object.values(ChainType);
    const watcherPerformances: Record<string, Record<string, WatcherPerformanceAddressStat[]>> = {};

    for (const chainType of chainTypes) {
      const result = await this.storageService.getData<Record<string, WatcherPerformanceAddressStat[]>>(
        rs_WatcherReportsStoreName, chainType
      );

      const monthStats = (Array.isArray(result) ? result[0] : result) as unknown as Record<string, WatcherPerformanceAddressStat[]> | undefined;
      if (monthStats) {
        watcherPerformances[chainType] = monthStats;
      }
    }

    const watcherPerformanceStats: WatchersPerformanceStats = {
      watcherPerformances
    };
    return watcherPerformanceStats;
  }

  async getAdressPermitsByChainType(
    chainType: string,
    activeOnly: boolean,
    startMonth: number | null,
    startYear: number | null,
    endMonth: number | null,
    endYear: number | null
  ): Promise<PermitTx[]> {
    var permits = await super.getAdressPermits(activeOnly, startMonth, startYear, endMonth, endYear);


    permits = permits.filter((tx) => !Object.values(permitTriggerAddresses).includes(tx.address));
    permits = permits.filter((tx) => tx.chainType === chainType);
    return permits;
  }




  override async addData(
    address: string,
    transactions: TransactionItem[]
  ): Promise<void> {
    await super.addData(address, transactions);

    var chainType = getChainTypeForPermitTriggerAddress(address);

    if (chainType === undefined || chainType === null) {
      return;
    }

    var performances = await this.getWatcherPerformanceByChainTypeFromReports();

    const watcherPerformances = performances.watcherPerformances ?? {};
    Object.keys(watcherPerformances).forEach((c) => {
      const monthStats = watcherPerformances[c];
      this.storageService.addData<Record<string, WatcherPerformanceAddressStat[]>>(rs_WatcherReportsStoreName, [monthStats], c);
    });

    await this.eventSender?.sendEvent({
      type: EventType.ReportsChanged,
      data: performances,
    });
  }


  override getMaxDownloadDateDifference(): number {
    const now = new Date();
    const firstOfPreviousMonth = new Date(now.getFullYear(), now.getMonth() - this.reportsMonthsDownload + 1, 1);
    return now.getTime() - firstOfPreviousMonth.getTime() + 2 * 24 * 60 * 60 * 1000;
  }

}
