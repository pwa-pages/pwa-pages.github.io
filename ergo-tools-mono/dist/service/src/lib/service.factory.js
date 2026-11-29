"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StorageType = exports.CreateWatcherDownloadService = exports.GetPermitTriggerAddresses = void 0;
exports.createServices = createServices;
const chain_performance_data_service_1 = require("./chain.performance.data.service");
const chain_service_1 = require("./chain.service");
const chart_service_1 = require("./chart.service");
const constants_1 = require("./constants");
const download_service_1 = require("./download.service");
const download_status_service_1 = require("./download.status.service");
const events_data_service_1 = require("./events.data.service");
const memory_storage_service_1 = require("./memory.storage.service");
const mywatcher_data_service_1 = require("./mywatcher.data.service");
const permits_data_service_1 = require("./permits.data.service");
const price_service_1 = require("./price.service");
const process_event_service_1 = require("./process.event.service");
const reports_data_service_1 = require("./reports.data.service");
const reward_data_service_1 = require("./reward.data.service");
const transaction_download_service_1 = require("./transaction.download.service");
const watchers_data_service_1 = require("./watchers.data.service");
const GetPermitTriggerAddresses = () => {
    return chain_service_1.permitTriggerAddresses;
};
exports.GetPermitTriggerAddresses = GetPermitTriggerAddresses;
/*
export function CreatePermitsDownloadService(
  maxDownloadDateDifference: number
): TransactionDownloadService<PermitTx> {

  var storageService = new MemoryStorageService<PermitTx>();
  const permitsDataService: PermitsDataService =
    new PermitsDataService(storageService, rs_ActivePermitTxStoreName, maxDownloadDateDifference);

  return new TransactionDownloadService<PermitTx>(
    rs_FullDownloadsBatchSize,
    rs_InitialNDownloads,
    permitsDataService,
    null as unknown as EventSender,
    null,
  );
}
  */
const CreateWatcherDownloadService = () => {
    var storageService = new memory_storage_service_1.MemoryStorageService();
    const permitsDataService = new permits_data_service_1.PermitsDataService(storageService, constants_1.rs_ActivePermitTxStoreName);
    const watcherDataService = new mywatcher_data_service_1.MyWatcherDataService(permitsDataService);
    return new transaction_download_service_1.TransactionDownloadService(constants_1.rs_FullDownloadsBatchSize, constants_1.rs_InitialNDownloads, watcherDataService, null, null);
};
exports.CreateWatcherDownloadService = CreateWatcherDownloadService;
var StorageType;
(function (StorageType) {
    StorageType[StorageType["Memory"] = 0] = "Memory";
    StorageType[StorageType["IndexedDB"] = 1] = "IndexedDB";
    StorageType[StorageType["FileSystem"] = 2] = "FileSystem";
})(StorageType || (exports.StorageType = StorageType = {}));
async function createServices(eventSender, storageService, serviceProfile) {
    const createDownloadStatusService = (dataService) => {
        return new download_status_service_1.DownloadStatusService(dataService, storageService);
    };
    const chartService = new chart_service_1.ChartService();
    const rewardDataService = new reward_data_service_1.RewardDataService(storageService, chartService, eventSender);
    const downloadServciceCurrencyRates = new download_service_1.DownloadService(storageService);
    const priceService = new price_service_1.PriceService(downloadServciceCurrencyRates);
    const permitsDataService = new permits_data_service_1.PermitsDataService(storageService);
    const eventsDataService = new events_data_service_1.EventsDataService(storageService, priceService, eventSender);
    var reportsMonthsDownload = 2;
    if (serviceProfile == process_event_service_1.ServiceProfile.MCP) {
        reportsMonthsDownload = 6;
    }
    const reportsDataService = new reports_data_service_1.ReportsDataService(storageService, eventSender, reportsMonthsDownload);
    const myWatcherDataService = new mywatcher_data_service_1.MyWatcherDataService(permitsDataService);
    const downloadServiceWatcherInfo = new download_service_1.DownloadService(storageService);
    const watchersDataService = new watchers_data_service_1.WatchersDataService(downloadServiceWatcherInfo, priceService, eventSender);
    const chainPerformanceDataService = new chain_performance_data_service_1.ChainPerformanceDataService(storageService, eventSender);
    const downloadStatusRewardDataService = createDownloadStatusService(rewardDataService);
    const downloadStatusWatcherDataService = createDownloadStatusService(myWatcherDataService);
    const downloadStatusPermitsDataService = createDownloadStatusService(permitsDataService);
    const downloadStatusReportsDataService = createDownloadStatusService(reportsDataService);
    const downloadStatusChainPerformanceDataService = createDownloadStatusService(chainPerformanceDataService);
    const downloadStatusEventsDataService = createDownloadStatusService(eventsDataService);
    const downloadRewardService = new transaction_download_service_1.TransactionDownloadService(constants_1.rs_FullDownloadsBatchSize, constants_1.rs_InitialNDownloads, rewardDataService, eventSender, downloadStatusRewardDataService);
    const downloadMyWatchersService = new transaction_download_service_1.TransactionDownloadService(constants_1.rs_FullDownloadsBatchSize, constants_1.rs_InitialNDownloads, myWatcherDataService, eventSender, downloadStatusWatcherDataService);
    const downloadActivePermitsService = new transaction_download_service_1.TransactionDownloadService(constants_1.rs_FullDownloadsBatchSize, constants_1.rs_InitialNDownloads, permitsDataService, eventSender, downloadStatusPermitsDataService);
    const downloadReportsService = new transaction_download_service_1.TransactionDownloadService(constants_1.rs_FullDownloadsBatchSize, constants_1.rs_InitialNDownloads, reportsDataService, eventSender, downloadStatusReportsDataService);
    const downloadPerfService = new transaction_download_service_1.TransactionDownloadService(constants_1.rs_PerfFullDownloadsBatchSize, constants_1.rs_PerfInitialNDownloads, chainPerformanceDataService, eventSender, downloadStatusChainPerformanceDataService);
    const downloadEventsService = new transaction_download_service_1.TransactionDownloadService(constants_1.rs_FullDownloadsBatchSize, constants_1.rs_InitialNDownloads, eventsDataService, eventSender, downloadStatusEventsDataService);
    return {
        dataService: rewardDataService,
        chainPerformanceDataService,
        myWatcherDataService: myWatcherDataService,
        watchersDataService: watchersDataService,
        downloadService: downloadRewardService,
        chartService,
        downloadPerfService,
        downloadMyWatchersService,
        downloadActivePermitsService,
        permitsDataService,
        reportsDataService,
        downloadReportsService,
        eventsDataService,
        downloadEventsService,
    };
}
//# sourceMappingURL=service.factory.js.map