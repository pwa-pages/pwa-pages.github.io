"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TransactionDownloadService = void 0;
const constants_1 = require("./constants");
const models_1 = require("./models");
const utils_1 = require("./utils");
// eslint-disable-next-line @typescript-eslint/no-unused-vars
class TransactionDownloadService {
    static { this.busyCounter = 0; }
    //private static addressDownloadDateMap = new Map<string, Date>();
    constructor(downloadFullSize, downloadInitialSize, dataService, eventSender, downloadStatusServiceContract, urlConfigs) {
        this.dataService = dataService;
        this.eventSender = eventSender;
        this.downloadStatusServiceContract = downloadStatusServiceContract;
        this.urlConfigs = urlConfigs;
        this.downloadFullSize = constants_1.rs_FullDownloadsBatchSize;
        this.downloadInitialSize = constants_1.rs_InitialNDownloads;
        this.getUrlConfig = (key) => this.urlConfigs[key][0];
        this.downloadFullSize = downloadFullSize;
        this.downloadInitialSize = downloadInitialSize;
    }
    isBusy() {
        return TransactionDownloadService.busyCounter > 0;
    }
    getDataService() {
        return this.dataService;
    }
    async fetchTransactions(url) {
        try {
            const response = await fetch(url);
            if (!response.ok)
                throw new Error(`Server returned code: ${response.status}`);
            return (await response.json());
        }
        catch (error) {
            console.error(`An error occurred: ${error}`);
            throw error;
        }
    }
    async downloadTransactions(address, offset = 0, limit = 500, urlConfig) {
        var a = new models_1.Address(address, null);
        if (urlConfig.isNode) {
            const url = `${urlConfig.url}/blockchain/transaction/byAddress?offset=${offset}&limit=${limit}`;
            console.log(`Downloading for address: ${a.largeAddressForDisplay}, offset: ${offset}, size: ${limit}`);
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'text/plain',
                },
                body: address,
            });
            if (!response.ok)
                throw new Error(`Server returned code: ${response.status}`);
            const data = (await response.json());
            (0, utils_1.initializeTransactionRegisters)(data.items);
            const result = {
                transactions: data.items,
                total: data.total,
                items: [],
            };
            for (const item of data.items) {
                const inputDate = new Date(item.timestamp);
                if (inputDate < constants_1.rs_StartFrom) {
                    return result;
                }
            }
            return result;
        }
        else {
            const url = `https://${urlConfig.url}/api/v1/addresses/${address}/transactions?offset=${offset}&limit=${limit}`;
            console.log(`Downloading for address: ${a.largeAddressForDisplay}, offset: ${offset}, size: ${limit}`);
            const response = await this.fetchTransactions(url);
            (0, utils_1.initializeTransactionRegisters)(response.items);
            const result = {
                transactions: response.items,
                total: response.total,
                items: [],
            };
            for (const item of response.items) {
                const inputDate = new Date(item.timestamp);
                if (inputDate < constants_1.rs_StartFrom) {
                    return result;
                }
            }
            return result;
        }
    }
    async downloadForAddresses(urlConfig, addresses) {
        console.log('Start downloading for all addresses');
        try {
            if (!addresses) {
                addresses = (await this.dataService.storageService.getData(constants_1.rs_AddressDataStoreName)).map(a => a.address);
            }
            const downloadPromises = addresses.map(async (address) => {
                await this.downloadForAddress(address, urlConfig);
            });
            await Promise.all(downloadPromises);
        }
        catch (e) {
            console.error('Error downloading for addresses:', e);
        }
        finally {
            console.log('End downloading for all addresses');
        }
    }
    // Busy Counter
    increaseBusyCounter(address) {
        if (TransactionDownloadService.busyCounter === 0) {
            this.eventSender?.sendEvent({
                type: models_1.EventType.StartFullDownload,
                data: address,
            });
        }
        TransactionDownloadService.busyCounter++;
    }
    decreaseBusyCounter(address) {
        TransactionDownloadService.busyCounter--;
        var a = new models_1.Address(address, null);
        console.log('done for address: ', a.largeAddressForDisplay, ', active downloads left: ', TransactionDownloadService.busyCounter);
        if (TransactionDownloadService.busyCounter === 0) {
            this.eventSender?.sendEvent({
                type: models_1.EventType.EndFullDownload,
                data: address,
            });
        }
    }
    // Download All for Address (recursive)
    async downloadAllForAddress(address, offset, urlConfig, callback) {
        this.increaseBusyCounter(address);
        try {
            const result = await this.downloadTransactions(address, offset, this.downloadFullSize + 10, urlConfig);
            if (!result.transactions ||
                result.transactions.length === 0 ||
                offset > 100000) {
                await this.downloadStatusServiceContract?.setDownloadStatus(address, 'true');
                return;
            }
            var downloadStatus = (await this.downloadStatusServiceContract?.getDownloadStatus(address))?.status || 'false';
            if (downloadStatus === 'true') {
                var existingData = await this.dataService.getExistingData(result.transactions[result.transactions.length - 1], address);
                if (existingData) {
                    await this.dataService.allDataAvailable(address);
                }
            }
            await this.dataService.addData(address, result.transactions);
            if (callback) {
                await callback?.();
            }
            //await this.dataService.compressInputs();
            if (this.dataService.getMaxDownloadDateDifference() >
                new Date().getTime() -
                    new Date(result.transactions[result.transactions.length - 1].timestamp).getTime()) {
                await this.downloadAllForAddress(address, offset + this.downloadFullSize, urlConfig, callback);
            }
            else {
                await this.downloadStatusServiceContract?.setDownloadStatus(address, 'true');
            }
        }
        catch (e) {
            throw e;
        }
        finally {
            this.decreaseBusyCounter(address);
        }
    }
    async downloadForAddress(address, urlConfig, callback, options) {
        this.increaseBusyCounter(address);
        let failed = false;
        try {
            const result = await this.downloadTransactions(address, 0, this.downloadInitialSize, urlConfig);
            const itemsz = result.transactions.length;
            let existingData = null;
            if (itemsz > this.downloadInitialSize / 4) {
                for (let i = Math.floor(itemsz / 4); i < itemsz - Math.floor(itemsz / 4); i++) {
                    const item = result.transactions[i];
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
            var a = new models_1.Address(address, null);
            const downloadStatus = (await this.downloadStatusServiceContract?.getDownloadStatus(address))?.status || 'false';
            if (existingData && downloadStatus === 'true') {
                console.log(`Found existing boxId in db for ${a.largeAddressForDisplay}, no need to download more.`);
                await this.dataService.allDataAvailable(address);
            }
            else if (itemsz >= this.downloadInitialSize && this.dataService.shouldDownload(new Date(result.transactions[result.transactions.length - 1].timestamp))) {
                await this.downloadStatusServiceContract?.setDownloadStatus(address, 'false');
                console.log(`Downloading all tx's for : ${a.largeAddressForDisplay}`);
                await this.downloadAllForAddress(address, 0, urlConfig, callback);
                return await this.dataService.getData();
            }
            else {
                await this.dataService.allDataAvailable(address);
            }
        }
        catch (e) {
            failed = true;
            console.error(e);
            if (options?.throwOnError) {
                throw e;
            }
        }
        finally {
            this.decreaseBusyCounter(address);
            if (!failed)
                await this.dataService.purgeData();
        }
        return null;
    }
}
exports.TransactionDownloadService = TransactionDownloadService;
if (typeof window !== 'undefined') {
    window.DownloadService = TransactionDownloadService;
}
//# sourceMappingURL=transaction.download.service.js.map