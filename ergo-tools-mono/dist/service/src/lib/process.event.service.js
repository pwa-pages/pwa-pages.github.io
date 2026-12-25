"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CreateProcessEventService = exports.ProcessEventService = exports.ServiceProfile = exports.ServiceWorkerEventSender = void 0;
const chain_service_1 = require("./chain.service");
const constants_1 = require("./constants");
const models_1 = require("./models");
const service_factory_1 = require("./service.factory");
// eslint-disable-next-line @typescript-eslint/no-unused-vars
class ServiceWorkerEventSender {
    async sendEvent(event) {
        const clientsList = await self.clients.matchAll({
            type: 'window',
            includeUncontrolled: true,
        });
        for (const client of clientsList) {
            client.postMessage(event);
        }
    }
}
exports.ServiceWorkerEventSender = ServiceWorkerEventSender;
var ServiceProfile;
(function (ServiceProfile) {
    ServiceProfile[ServiceProfile["MCP"] = 0] = "MCP";
    ServiceProfile[ServiceProfile["ANGULAR"] = 1] = "ANGULAR";
    ServiceProfile[ServiceProfile["ANGULAR_ELEMENTS"] = 2] = "ANGULAR_ELEMENTS";
    ServiceProfile[ServiceProfile["SERVICE_WORKER"] = 3] = "SERVICE_WORKER";
})(ServiceProfile || (exports.ServiceProfile = ServiceProfile = {}));
class ProcessEventService {
    constructor(eventSender, storageService, serviceProfile, urlConfigs = constants_1.globalUrlConfigs) {
        this.eventSender = eventSender;
        this.storageService = storageService;
        this.serviceProfile = serviceProfile;
        this.urlConfigs = urlConfigs;
        this.services = null;
    }
    isBusy() {
        return this.services?.downloadService.isBusy() ?? false;
    }
    async processEvent(event, options) {
        try {
            if (event.type === models_1.EventType.StatisticsRequested ||
                event.type === models_1.EventType.ChainPerformanceRequested ||
                event.type === models_1.EventType.MyWatcherStatsRequested ||
                event.type === models_1.EventType.RequestInputsDownload ||
                event.type === models_1.EventType.ReportsRequested ||
                event.type === models_1.EventType.WatcherStatsRequested ||
                event.type === models_1.EventType.EventsRequested ||
                event.type === models_1.EventType.AllWatchersDataRequested) {
                if (!this.services) {
                    this.services = await (0, service_factory_1.createServices)(this.eventSender, this.storageService, this.serviceProfile, this.urlConfigs);
                }
                switch (event.type) {
                    case models_1.EventType.RequestInputsDownload:
                        await this.processRequestInputsDownload(event, this.services);
                        break;
                    case models_1.EventType.StatisticsRequested:
                        await this.processStatisticsRequested(this.services);
                        break;
                    case models_1.EventType.MyWatcherStatsRequested:
                        await this.processMyWatcherStatsRequested(event, this.services);
                        break;
                    case models_1.EventType.ChainPerformanceRequested:
                        await this.processChainPerformanceRequested(this.services);
                        break;
                    case models_1.EventType.ReportsRequested:
                        await this.processReportsRequested(event, this.services);
                        break;
                    case models_1.EventType.WatcherStatsRequested:
                        await this.processWatcherStatsRequested(this.services);
                        break;
                    case models_1.EventType.EventsRequested:
                        await this.processEventsRequested(this.services);
                        break;
                    case models_1.EventType.AllWatchersDataRequested:
                        await this.processAllWatchersDataRequested(this.services);
                        break;
                }
            }
        }
        catch (error) {
            console.error('Error initializing IndexedDB or downloading addresses:', error);
            if (options?.throwOnError) {
                throw error;
            }
        }
    }
    async processEventsRequested(services) {
        const sendEventsChanged = async (includeEmpty = false) => {
            const events = await services.eventsDataService.getData();
            if (!includeEmpty && (!events || events.length === 0))
                return;
            await this.eventSender.sendEvent({
                type: models_1.EventType.EventsChanged,
                data: events,
            });
        };
        await sendEventsChanged();
        const addresses = [...new Set(Object.values(chain_service_1.permitBulkAddresses).filter((address) => !!address))];
        await this.processActivePermits(new Set((0, chain_service_1.getActiveChainTypes)()), services, addresses, sendEventsChanged(true));
        await sendEventsChanged(true);
        const results = await Promise.allSettled(addresses.map((address) => services.downloadEventsService.downloadForAddress(address, services.downloadService.getUrlConfigs(constants_1.UrlAction.PermitBulkTransactions), () => sendEventsChanged(), { throwOnError: true })));
        const failures = results.filter((result) => result.status === 'rejected');
        if (failures.length > 0) {
            throw new AggregateError(failures.map((failure) => failure.reason), 'Failed to download events for one or more bulk addresses');
        }
        await sendEventsChanged(true);
    }
    async processWatcherStatsRequested(services) {
        console.log('Rosen service worker received WatcherStatsRequested initiating syncing of data by downloading from blockchain');
        await services.watchersDataService.download();
    }
    async processReportsRequested(event, services) {
        if (event.data && typeof event.data === 'string') {
            var chainType = event.data;
            for (const [addressChainType, address] of Object.entries(chain_service_1.permitTriggerAddresses)) {
                if (addressChainType === chainType && address != null) {
                    var performances = await services.reportsDataService.getWatcherPerformanceByChainType();
                    await this.eventSender?.sendEvent({
                        type: models_1.EventType.ReportsChanged,
                        data: performances,
                    });
                    await services.downloadReportsService.downloadForAddress(address, services.downloadService.getUrlConfigs(constants_1.UrlAction.PermitTriggerTransactions));
                    performances = await services.reportsDataService.getWatcherPerformanceByChainType();
                    await this.eventSender?.sendEvent({
                        type: models_1.EventType.ReportsChanged,
                        data: performances,
                    });
                }
            }
        }
    }
    async processAllWatchersDataRequested(services) {
        const performancesByAddress = await Promise.all(Object.entries(chain_service_1.permitTriggerAddresses).map(async ([_, address]) => {
            if (address != null) {
                let performances = await services.reportsDataService.getWatcherPerformanceByChainType();
                await this.eventSender?.sendEvent({
                    type: models_1.EventType.ReportsChanged,
                    data: performances,
                });
                await services.downloadReportsService.downloadForAddress(address, services.downloadService.getUrlConfigs(constants_1.UrlAction.PermitTriggerTransactions));
                performances = await services.reportsDataService.getWatcherPerformanceByChainType();
                await this.eventSender?.sendEvent({
                    type: models_1.EventType.ReportsChanged,
                    data: performances,
                });
                return performances;
            }
            return undefined;
        }));
        const watcherAddresses = [
            ...new Set(performancesByAddress
                .flatMap((performances) => Object.values(performances?.watcherPerformances ?? {}))
                .flatMap((performanceByMonth) => Object.values(performanceByMonth))
                .flatMap((addressStats) => addressStats.map((stat) => stat.address?.address))
                .filter((address) => address !== undefined && address !== '')),
        ];
        await this.processStatisticsForAddresses(services, watcherAddresses);
        await this.processMyWatcherStatsRequestedForAddresses(watcherAddresses, services);
    }
    async processRequestInputsDownload(event, services) {
        console.log('Rosen service worker received RequestInputsDownload initiating syncing of data by downloading from blockchain, event.data: ' +
            event.data);
        var inputs = await services.rewardDataService.getSortedInputs();
        const addressCharts = await services.chartService.getAddressCharts(inputs);
        await this.eventSender?.sendEvent({
            type: models_1.EventType.AddressChartChanged,
            data: addressCharts,
        });
        this.eventSender?.sendEvent({
            type: models_1.EventType.InputsChanged,
            data: inputs,
        });
        if (event.data && typeof event.data === 'string') {
            await services.downloadService.downloadForAddress(event.data, services.downloadService.getUrlConfigs(constants_1.UrlAction.StatisticsTransactions));
        }
        else {
            await services.downloadService.downloadForAddresses(services.downloadService.getUrlConfigs(constants_1.UrlAction.StatisticsTransactions));
        }
    }
    async processStatisticsRequested(services) {
        console.log('Rosen service worker received StatisticsScreenLoaded initiating syncing of data by downloading from blockchain');
        const inputs = await services.rewardDataService.getSortedInputs();
        await this.eventSender?.sendEvent({
            type: models_1.EventType.InputsChanged,
            data: inputs,
        });
        await services.downloadService.downloadForAddresses(services.downloadService.getUrlConfigs(constants_1.UrlAction.StatisticsTransactions));
        await services.rewardDataService.sendUpdateEvents();
    }
    async processStatisticsForAddresses(services, addresses) {
        console.log('Rosen service worker received StatisticsScreenLoaded initiating syncing of data by downloading from blockchain');
        const inputs = await services.rewardDataService.getSortedInputs();
        await this.eventSender?.sendEvent({
            type: models_1.EventType.InputsChanged,
            data: inputs,
        });
        await services.downloadService.downloadForAddresses(services.downloadService.getUrlConfigs(constants_1.UrlAction.StatisticsTransactions), addresses);
    }
    async processChainPerformanceRequested(services) {
        console.log('Rosen service worker received PerformanceScreenLoaded');
        console.log('Downloading perftxs.');
        const perfTxs = await services.chainPerformanceDataService.getPerfTxs();
        await this.eventSender?.sendEvent({
            type: models_1.EventType.ChainPerfChartChanged,
            data: perfTxs,
        });
        await services.downloadPerfService.downloadForAddress(chain_service_1.hotWalletAddress, services.downloadService.getUrlConfigs(constants_1.UrlAction.StatisticsTransactions));
    }
    async processMyWatcherStatsRequested(event, services) {
        const { addresses } = event.data;
        await this.processMyWatcherStatsRequestedForAddresses(addresses, services);
    }
    async processMyWatcherStatsRequestedForAddresses(addresses, services) {
        console.log('Rosen service worker received MyWatcherStatsRequested initiating syncing of data by downloading from blockchain');
        const permits = await services.myWatcherDataService.getAdressPermits(addresses);
        const chainTypes = this.extractChainTypes(permits, addresses);
        await this.sendPermitsChangedEvent(permits);
        if (chainTypes.size === 0) {
            await this.downloadForChainPermitAddresses(addresses, services);
            const updatedPermits = await this.sendPermitChangedEvent(services, addresses);
            const updatedChainTypes = this.extractChainTypes(updatedPermits, addresses);
            await this.processActivePermits(updatedChainTypes, services, addresses);
            await this.eventSender?.sendEvent({
                type: models_1.EventType.MyWatcherStatsRequestFinished,
                data: addresses,
            });
            return;
        }
        await this.processActivePermits(chainTypes, services, addresses);
        await this.downloadForChainPermitAddresses(addresses, services);
        await this.sendPermitChangedEvent(services, addresses);
        const updatedPermits = await services.myWatcherDataService.getAdressPermits(addresses);
        const updatedChainTypes = this.extractChainTypes(updatedPermits, addresses);
        const chainTypesChanged = updatedChainTypes.size !== chainTypes.size ||
            [...updatedChainTypes].some((chainType) => !chainTypes.has(chainType));
        if (chainTypesChanged) {
            await this.processActivePermits(updatedChainTypes, services, addresses);
        }
        await this.eventSender?.sendEvent({
            type: models_1.EventType.MyWatcherStatsRequestFinished,
            data: addresses,
        });
    }
    extractChainTypes(permits, addresses) {
        const chainTypes = new Set();
        for (const permit of Object.values(permits)) {
            if (permit && permit.chainType && addresses.includes(permit.address)) {
                chainTypes.add(permit.chainType);
            }
        }
        return chainTypes;
    }
    async processActivePermits(chainTypes, services, addresses, permitTxsPromise = null) {
        await Promise.all(Array.from(chainTypes).map(async (chainType) => {
            await services.permitsDataService.downloadOpenBoxes(chainType);
        }));
        await this.sendPermitChangedEvent(services, addresses);
        await Promise.all(Array.from(chainTypes).map(async (chainType) => {
            await this.downloadForActivePermitAddresses(addresses, chainType, services, permitTxsPromise);
        }));
        await this.sendPermitChangedEvent(services, addresses);
    }
    async downloadForChainPermitAddresses(addresses, services) {
        const permitAddressEntries = Object.entries(chain_service_1.permitAddresses).filter(([, address]) => address != null);
        await Promise.all(permitAddressEntries.map(([chainType, address]) => this.downloadForChainPermitAddress(addresses, chainType, address, services)));
    }
    async downloadForChainPermitAddress(addresses, chainType, address, services) {
        await services.downloadMyWatchersService.downloadForAddress(address, services.downloadService.getUrlConfigs(constants_1.UrlAction.PermitTransactions));
        const permits = await services.myWatcherDataService.getAdressPermits(addresses);
        await this.eventSender?.sendEvent({
            type: models_1.EventType.PermitsChanged,
            data: permits,
        });
        await this.eventSender?.sendEvent({
            type: models_1.EventType.AddressPermitsDownloaded,
            data: chainType,
        });
    }
    async sendPermitChangedEvent(services, addresses) {
        const permits = await services.myWatcherDataService.getAdressPermits(addresses);
        await this.eventSender?.sendEvent({
            type: models_1.EventType.PermitsChanged,
            data: permits,
        });
        return permits;
    }
    async sendPermitsChangedEvent(permits) {
        await this.eventSender?.sendEvent({
            type: models_1.EventType.PermitsChanged,
            data: permits,
        });
    }
    async downloadForActivePermitAddresses(allAddresses, chainType, services, permitTxsPromise = null) {
        const addresses = [];
        for (const [addressChainType, address] of Object.entries(chain_service_1.permitTriggerAddresses)) {
            if (addressChainType === chainType && address != null) {
                addresses.push(address);
            }
        }
        await Promise.all(addresses.map((address) => this.downloadForActivePermitAddress(allAddresses, address, services, permitTxsPromise)));
    }
    async downloadForActivePermitAddress(allAddresses, address, services, permitTxsPromise = null) {
        if (permitTxsPromise == null) {
            permitTxsPromise = this.sendPermitsChangedEventForAddresses(services, allAddresses);
        }
        await services.downloadActivePermitsService.downloadForAddress(address, services.downloadService.getUrlConfigs(constants_1.UrlAction.PermitTriggerTransactions), () => permitTxsPromise);
    }
    async sendPermitsChangedEventForAddresses(services, addresses) {
        const permits = await services.myWatcherDataService.getAdressPermits(addresses);
        await this.eventSender?.sendEvent({
            type: models_1.EventType.PermitsChanged,
            data: permits,
        });
    }
}
exports.ProcessEventService = ProcessEventService;
const CreateProcessEventService = (eventSender, storageService, serviceProfile, urlConfigs = constants_1.globalUrlConfigs) => {
    return new ProcessEventService(eventSender, storageService, serviceProfile, urlConfigs);
};
exports.CreateProcessEventService = CreateProcessEventService;
//# sourceMappingURL=process.event.service.js.map