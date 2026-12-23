"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GetWatcherDataService = exports.PermitsDataService = void 0;
const chain_service_1 = require("./chain.service");
const constants_1 = require("./constants");
const data_service_1 = require("./data.service");
const models_1 = require("./models");
const mywatcher_data_service_1 = require("./mywatcher.data.service");
const utils_1 = require("./utils");
// eslint-disable-next-line @typescript-eslint/no-unused-vars
class PermitsDataService extends data_service_1.DataService {
    getData() {
        return this.storageService.getData(this.storeName);
    }
    async getExistingData(transaction, address) {
        for (const input of transaction.inputs) {
            if (input.boxId) {
                const data = await this.storageService.getDataById(this.storeName, this.createUniqueId(input.boxId, transaction.id, address));
                if (data) {
                    return data;
                }
            }
        }
        for (const output of transaction.outputs) {
            if (output.boxId) {
                const data = await this.storageService.getDataById(this.storeName, this.createUniqueId(output.boxId, transaction.id, address));
                if (data) {
                    return data;
                }
            }
        }
        return null;
    }
    constructor(db, eventUtils, storeName = constants_1.rs_ActivePermitTxStoreName, maxDownloadDateDifference = 204800000) {
        super(db);
        this.eventUtils = eventUtils;
        this.storeName = storeName;
        this.maxDownloadDateDifference = maxDownloadDateDifference;
    }
    createUniqueId(boxId, transactionId, address) {
        const str = `${transactionId}_${boxId}_${address}`;
        let hash = 0, i, chr;
        for (i = 0; i < str.length; i++) {
            chr = str.charCodeAt(i);
            hash = (hash << 5) - hash + chr;
            hash |= 0;
        }
        return hash.toString();
    }
    async createPermitTx(boxId, transactionId, transactionAddress, input, date, chainType) {
        for (const [key, triggerAddress] of Object.entries(chain_service_1.permitTriggerAddresses)) {
            if (triggerAddress === input.address) {
                input.address = `trigger_address_${key}`;
                break;
            }
        }
        for (const [key, bulkAddress] of Object.entries(chain_service_1.permitBulkAddresses)) {
            if (bulkAddress === input.address) {
                input.address = `bulk_address_${key}`;
                break;
            }
        }
        for (const [key, rewardAddress] of Object.entries(chain_service_1.rewardAddresses)) {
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
    getDataType() {
        return 'activepermit';
    }
    getMaxDownloadDateDifference() {
        return this.maxDownloadDateDifference;
    }
    async getWatcherPermits() {
        const permitsPromise = this.storageService.getData(this.storeName);
        try {
            const permits = await permitsPromise;
            permits.forEach((permit) => {
                permit.assets = permit.assets.filter((asset) => asset.tokenId != null && asset.tokenId in chain_service_1.rwtTokenIds);
            });
            permits.sort((a, b) => b.date.getTime() - a.date.getTime());
            return permits;
        }
        catch (error) {
            console.error(error);
            return [];
        }
    }
    async downloadOpenBoxes(chainType) {
        let addresses = [];
        Object.entries(chain_service_1.permitBulkAddresses).forEach(([key, address]) => {
            if (key === chainType && address != null) {
                addresses.push(address);
            }
        });
        const downloadPromises = addresses.map(async (address) => {
            let url = 'https://api.ergoplatform.com/api/v1/boxes/unspent/byAddress/' +
                address;
            const response = await fetch(url);
            if (!response.ok)
                throw new Error(`Server returned code: ${response.status}`);
            await this.saveOpenBoxes(address, await response.json());
        });
        await Promise.all(downloadPromises);
    }
    async saveOpenBoxes(address, openBoxesJson) {
        const boxes = {
            address: address,
            openBoxesJson: openBoxesJson,
        };
        await this.storageService.addData(constants_1.rs_OpenBoxesStoreName, [boxes]);
    }
    async getOpenBoxesMap() {
        const openBoxesMap = {};
        const boxes = await this.storageService.getData(constants_1.rs_OpenBoxesStoreName);
        const boxesByAddress = new Map();
        for (const box of boxes) {
            const matchingBoxes = boxesByAddress.get(box.address);
            if (matchingBoxes) {
                matchingBoxes.push(box);
            }
            else {
                boxesByAddress.set(box.address, [box]);
            }
        }
        for (const [chainType, address] of Object.entries(chain_service_1.permitBulkAddresses)) {
            if (address) {
                const matchingBoxes = boxesByAddress.get(address);
                openBoxesMap["bulk_address_" + chainType] = matchingBoxes
                    ? matchingBoxes.flatMap((box) => this.parseOpenBoxes(box.openBoxesJson))
                    : null;
            }
        }
        for (const inputs of Object.values(openBoxesMap)) {
            if (inputs)
                (0, utils_1.initializeInputRegisters)(inputs);
        }
        return openBoxesMap;
    }
    parseOpenBoxes(openBoxesJson) {
        const parsed = typeof openBoxesJson === "string"
            ? JSON.parse(openBoxesJson)
            : openBoxesJson;
        let items;
        if (Array.isArray(parsed)) {
            items = parsed;
        }
        else if (typeof parsed === "object" && parsed !== null && "items" in parsed) {
            items = parsed.items;
        }
        else {
            throw new Error("Open boxes payload must be an array or contain an items array");
        }
        if (!Array.isArray(items)) {
            throw new Error("Open boxes payload items must be an array");
        }
        return items.map((item, index) => {
            if (typeof item !== "object" ||
                item === null ||
                !("boxId" in item) ||
                typeof item.boxId !== "string") {
                throw new Error(`Open boxes payload item ${index} has no valid boxId`);
            }
            return item;
        });
    }
    shouldAddInputToDb(address, assets, item) {
        if (Object.values(chain_service_1.permitTriggerAddresses).includes(address)) {
            return true;
        }
        if (address != null && address.length <= 100 && assets.length > 0) {
            if (item.outputs.some((output) => Object.values(chain_service_1.permitBulkAddresses).includes(output.address))) {
                return false;
            }
            return true;
        }
        return false;
    }
    shouldAddOutputToDb(address) {
        return (Object.values(chain_service_1.permitBulkAddresses).includes(address) ||
            Object.values(chain_service_1.permitTriggerAddresses).includes(address) ||
            Object.values(chain_service_1.rewardAddresses).includes(address));
    }
    async getAdressPermits(activeOnly, matchAnyAddress = false, frommonth = null, fromyear = null, tomonth = null, toyear = null, addresses = null) {
        const permits = await this.getWatcherPermits();
        const openBoxesMap = activeOnly ? await this.getOpenBoxesMap() : null;
        const addressSet = addresses != null && addresses.length > 0 ? new Set(addresses) : null;
        const triggerAddresses = new Set(Object.values(chain_service_1.permitTriggerAddresses));
        const bulkAddresses = new Set(Object.values(chain_service_1.permitBulkAddresses));
        const triggerOutputsByTxId = new Map();
        const bulkByTxId = new Map();
        const boxIdMap = new Map();
        for (const permit of permits) {
            const boxPermits = boxIdMap.get(permit.boxId);
            if (boxPermits)
                boxPermits.push(permit);
            else
                boxIdMap.set(permit.boxId, [permit]);
            if (triggerAddresses.has(permit.address) || permit.address.startsWith("trigger_address")) {
                const outputs = triggerOutputsByTxId.get(permit.transactionId);
                if (outputs)
                    outputs.push(permit);
                else
                    triggerOutputsByTxId.set(permit.transactionId, [permit]);
            }
            if (bulkAddresses.has(permit.address) || permit.address.startsWith("bulk_address_")) {
                const bulk = bulkByTxId.get(permit.transactionId);
                if (bulk)
                    bulk.push(permit);
                else
                    bulkByTxId.set(permit.transactionId, [permit]);
            }
        }
        const filterDates = frommonth != null && fromyear != null && tomonth != null && toyear != null;
        const bulkMatchesDate = (bulk) => {
            if (!filterDates)
                return true;
            const date = new Date(bulk.date);
            const year = date.getFullYear();
            const month = date.getMonth() + 1;
            return (year > fromyear || (year === fromyear && month >= frommonth)) &&
                (year < toyear || (year === toyear && month <= tomonth));
        };
        const result = [];
        const seen = new Set();
        // The original active-mode check sees entries before final deduplication.
        const addedBoxIds = new Set();
        const addPermit = (permit) => {
            if (activeOnly)
                addedBoxIds.add(permit.boxId);
            const key = `${permit.transactionId}:${permit.address}`;
            if (!seen.has(key)) {
                seen.add(key);
                result.push(permit);
            }
        };
        // In inactive mode resolution depends only on the transaction, not the permit.
        const resolutionByTxId = new Map();
        for (const permit of permits) {
            if (!matchAnyAddress && activeOnly && (!addressSet || !addressSet.has(permit.address)))
                continue;
            if (permit.address.startsWith("trigger_address_") ||
                permit.address.startsWith("bulk_address_") ||
                permit.address.startsWith("reward_address_"))
                continue;
            let resolution = activeOnly ? undefined : resolutionByTxId.get(permit.transactionId);
            if (!resolution) {
                let resolved = false;
                let matches = false;
                const outputs = triggerOutputsByTxId.get(permit.transactionId) ?? [];
                search: for (const output of outputs) {
                    const boxPermits = boxIdMap.get(output.boxId);
                    if (!boxPermits || boxPermits.length < 2)
                        continue;
                    resolved = true;
                    for (const linkedPermit of boxPermits) {
                        const bulkPermits = bulkByTxId.get(linkedPermit.transactionId) ?? [];
                        for (const bulk of bulkPermits) {
                            if (activeOnly) {
                                const openBoxes = openBoxesMap?.[bulk.address];
                                if (openBoxes?.some((input) => input.boxId === bulk.boxId) && !addedBoxIds.has(bulk.boxId)) {
                                    matches = true;
                                    var i = (openBoxesMap?.[bulk.address])?.find((input) => input.boxId === bulk.boxId);
                                    const register = i?.additionalRegisters?.R5;
                                    if (register) {
                                        const event = await this.eventUtils.getEvent(register, bulk.boxId, output.boxId, new Date(output.date || Date.now()), models_1.EventStatus.Processing);
                                        permit.event = event;
                                    }
                                    break search;
                                }
                            }
                            else if (bulkMatchesDate(bulk)) {
                                matches = true;
                                break search;
                            }
                        }
                    }
                }
                resolution = { resolved, matches };
                if (!activeOnly)
                    resolutionByTxId.set(permit.transactionId, resolution);
            }
            if (!resolution.resolved || resolution.matches) {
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
    async addData(address, transactions) {
        const tempData = [];
        const now = Date.now();
        let maxDiff = this.getMaxDownloadDateDifference();
        transactions.forEach((item) => {
            item.inputs.forEach(async (input) => {
                if (this.shouldAddInputToDb(input.address, input.assets, item) === false) {
                    return;
                }
                input.inputDate = new Date(item.timestamp);
                input.assets = input.assets.filter((a) => a.tokenId != null && a.tokenId in chain_service_1.rwtTokenIds);
                const permitTx = await this.createPermitTx(input.boxId, item.id, address, input, input.inputDate, (0, chain_service_1.getChainTypeForPermitTriggerAddress)(address));
                if (permitTx != null && permitTx.date && now - new Date(permitTx.date).getTime() <= maxDiff * 2) {
                    tempData.push(permitTx);
                }
            });
            item.outputs.forEach(async (output) => {
                if (this.shouldAddOutputToDb(output.address) === false) {
                    return;
                }
                output.outputDate = new Date(item.timestamp);
                output.assets = output.assets.filter((a) => a.tokenId != null && a.tokenId in chain_service_1.rwtTokenIds);
                output.assets.forEach((a) => {
                    a.amount = -a.amount;
                });
                const permitTx = await this.createPermitTx(output.boxId, item.id, address, output, output.outputDate, (0, chain_service_1.getChainTypeForPermitAddress)(address));
                if (permitTx != null && permitTx.date && now - new Date(permitTx.date).getTime() <= maxDiff * 2) {
                    tempData.push(permitTx);
                }
            });
        });
        await this.storageService.addData(this.storeName, tempData);
    }
    async purgeData() {
        let permitTxs = await this.storageService.getData(this.storeName);
        permitTxs = (await permitTxs).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
        let permitTx = null;
        if (permitTxs.length >= constants_1.rs_FullDownloadsBatchSize) {
            permitTx = permitTxs[constants_1.rs_FullDownloadsBatchSize - 1];
        }
        else {
            permitTx = permitTxs[permitTxs.length - 1];
        }
        let maxDiff = this.getMaxDownloadDateDifference();
        const now = Date.now();
        if (permitTx != null && now - permitTx.date.getTime() > maxDiff) {
            maxDiff = now - permitTx.date.getTime();
        }
        var purgePermitTxs = [];
        for (const permitTx of permitTxs) {
            if (permitTx.date &&
                now - new Date(permitTx.date).getTime() > maxDiff) {
                purgePermitTxs.push(permitTx);
            }
        }
        await this.storageService.deleteData(this.storeName, purgePermitTxs.map(pt => pt.id));
    }
}
exports.PermitsDataService = PermitsDataService;
const GetWatcherDataService = (permitsDataService) => {
    return new mywatcher_data_service_1.MyWatcherDataService(permitsDataService);
};
exports.GetWatcherDataService = GetWatcherDataService;
//# sourceMappingURL=permits.data.service.js.map