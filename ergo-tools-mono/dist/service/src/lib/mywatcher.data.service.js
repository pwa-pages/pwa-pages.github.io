"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MyWatcherDataService = void 0;
const chain_service_1 = require("./chain.service");
const constants_1 = require("./constants");
const data_service_1 = require("./data.service");
// eslint-disable-next-line @typescript-eslint/no-unused-vars
class MyWatcherDataService extends data_service_1.DataService {
    getData() {
        return this.storageService.getData(constants_1.rs_PermitTxStoreName);
    }
    async getExistingData(transaction, address) {
        for (const input of transaction.inputs) {
            if (input.boxId) {
                const data = await this.storageService.getDataById(constants_1.rs_PermitTxStoreName, this.createUniqueId(input.boxId, transaction.id, address));
                if (data) {
                    return data;
                }
            }
        }
        for (const output of transaction.outputs) {
            if (output.boxId) {
                const data = await this.storageService.getDataById(constants_1.rs_PermitTxStoreName, this.createUniqueId(output.boxId, transaction.id, address));
                if (data) {
                    return data;
                }
            }
        }
        return null;
    }
    constructor(permitsDataService) {
        super(permitsDataService.storageService);
        this.permitsDataService = permitsDataService;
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
    getDataType() {
        return 'permit';
    }
    async getWatcherPermits() {
        const permitsPromise = this.storageService.getData(constants_1.rs_PermitTxStoreName);
        console.log('Retrieving watcher permits and such');
        try {
            const permits = await permitsPromise;
            permits.forEach((permit) => {
                permit.assets = permit.assets
                    .filter((asset) => asset.tokenId == constants_1.rs_RSNTokenId)
                    .map((asset_1) => {
                    return asset_1;
                });
            });
            permits.sort((a, b) => b.date.getTime() - a.date.getTime());
            return await new Promise((resolve) => {
                resolve(permits);
            });
        }
        catch (error) {
            console.error(error);
            return [];
        }
    }
    shouldAddToDb(address, assets) {
        return (address != null &&
            address.length > 0 &&
            address.length <= 100 &&
            assets.some((asset) => asset.tokenId == constants_1.rs_RSNTokenId));
    }
    async getAdressPermits(addresses) {
        const permits = await this.getWatcherPermits();
        const widSums = {};
        const permitInfo = [];
        for (const permit of permits) {
            const sum = permit.assets.reduce((acc, asset) => {
                if (asset.tokenId == constants_1.rs_RSNTokenId) {
                    return acc + asset.amount / Math.pow(10, constants_1.rs_RSNDecimals);
                }
                return acc;
            }, 0);
            if (widSums[permit.wid]) {
                widSums[permit.wid] += sum;
            }
            else {
                widSums[permit.wid] = sum;
            }
        }
        for (const permit of permits) {
            if (!permitInfo.some((p) => p.address == permit.address)) {
                var permitCount = Math.floor((widSums[permit.wid] - (0, constants_1.rs_WatcherCollateralRSN)(permit.chainType)) / (0, constants_1.getPermitCost)(permit.chainType)) || 0;
                permitInfo.push({
                    address: permit.address,
                    wid: permit.wid,
                    lockedRSN: widSums[permit.wid],
                    activeLockedRSN: 0,
                    chainType: permit.chainType,
                    permitCount: permitCount < 0 ? 0 : permitCount,
                    activePermitCount: 0,
                });
            }
        }
        let addressActivePermits = await this.permitsDataService.getAdressPermits(true, null, null, null, null, addresses);
        for (const activePermit of addressActivePermits) {
            const info = permitInfo.find((p) => p.address === activePermit.address);
            if (info) {
                info.activeLockedRSN += (0, constants_1.getPermitCost)(activePermit.chainType);
            }
        }
        for (const permit of permitInfo) {
            permit.activePermitCount = Math.floor(permit.activeLockedRSN / (0, constants_1.getPermitCost)(permit.chainType));
        }
        return permitInfo;
    }
    async addData(address, transactions) {
        const tempData = [];
        transactions.forEach((item) => {
            let iwids = item.inputs
                .flatMap((input) => input.assets)
                .filter((asset) => asset.amount == 2 || asset.amount == 3)
                .flatMap((a) => a.tokenId);
            let owids = item.outputs
                .flatMap((output) => output.assets)
                .filter((asset) => asset.amount == 2 || asset.amount == 3)
                .flatMap((a) => a.tokenId);
            const allWids = Array.from(new Set([...iwids, ...owids]));
            item.inputs.forEach((input) => {
                if (this.shouldAddToDb(input.address, input.assets) === false) {
                    return;
                }
                input.inputDate = new Date(item.timestamp);
                input.assets = input.assets.filter((a) => a.tokenId == constants_1.rs_RSNTokenId || a.amount == 2 || a.amount == 3);
                let wid;
                for (wid of allWids) {
                    const PermitTx = {
                        id: this.createUniqueId(input.boxId, item.id, address),
                        address: input.address,
                        date: input.inputDate,
                        boxId: input.boxId,
                        assets: input.assets || [],
                        wid: wid ?? '',
                        chainType: (0, chain_service_1.getChainTypeForPermitAddress)(address),
                        transactionId: item.id,
                    };
                    if (PermitTx.assets.length > 0) {
                        tempData.push(PermitTx);
                    }
                }
            });
            item.outputs.forEach((output) => {
                if (this.shouldAddToDb(output.address, output.assets) === false) {
                    return;
                }
                output.outputDate = new Date(item.timestamp);
                output.assets = output.assets.filter((a) => a.tokenId == constants_1.rs_RSNTokenId || a.amount == 2 || a.amount == 3);
                output.assets.forEach((a) => {
                    a.amount = -a.amount;
                });
                let wid;
                for (wid of allWids) {
                    const PermitTx = {
                        id: this.createUniqueId(output.boxId, item.id, address),
                        address: output.address,
                        date: output.outputDate,
                        boxId: output.boxId,
                        assets: output.assets || [],
                        wid: wid ?? '',
                        chainType: (0, chain_service_1.getChainTypeForPermitAddress)(address),
                        transactionId: item.id,
                    };
                    if (PermitTx.assets.length > 0) {
                        tempData.push(PermitTx);
                    }
                }
            });
        });
        await this.storageService.addData(constants_1.rs_PermitTxStoreName, tempData);
    }
    async getSortedPermits() {
        const permitsPromise = await this.getWatcherPermits();
        const sortedPermits = [];
        console.log('start retrieving permits from database');
        try {
            const permits = await permitsPromise;
            permits.forEach((permitTx) => {
                sortedPermits.push({
                    id: permitTx.id,
                    date: permitTx.date,
                    address: permitTx.address,
                    assets: permitTx.assets,
                    wid: permitTx.wid,
                    boxId: permitTx.boxId,
                    chainType: permitTx.chainType ??
                        (0, chain_service_1.getChainTypeForPermitAddress)(permitTx.address),
                    transactionId: permitTx.transactionId,
                });
            });
            console.log('done retrieving permits from database ' + permits.length + ' permits');
            return await new Promise((resolve) => {
                resolve(sortedPermits);
            });
        }
        catch (error) {
            console.error(error);
            return sortedPermits;
        }
    }
}
exports.MyWatcherDataService = MyWatcherDataService;
//# sourceMappingURL=mywatcher.data.service.js.map