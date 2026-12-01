"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DataService = void 0;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
class DataService {
    constructor(storageService) {
        this.storageService = storageService;
    }
    allDataAvailable(_) {
        // Empty implementation
        return Promise.resolve();
    }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    async purgeData() {
        // Empty implementation
    }
    getMaxDownloadDateDifference() {
        return 3155760000000;
    }
    shouldDownload(_) {
        return true;
    }
}
exports.DataService = DataService;
//# sourceMappingURL=data.service.js.map