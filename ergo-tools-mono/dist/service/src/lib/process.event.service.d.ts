import { IStorageService, UrlConfigs } from "./constants";
import { EventPayload, EventSender, Services } from "./service.factory";
export declare class ServiceWorkerEventSender implements EventSender {
    sendEvent<T>(event: EventPayload<T>): Promise<void>;
}
export declare enum ServiceProfile {
    MCP = 0,
    ANGULAR = 1,
    ANGULAR_ELEMENTS = 2,
    SERVICE_WORKER = 3
}
export declare class ProcessEventService {
    private eventSender;
    private storageService;
    private serviceProfile;
    private urlConfigs;
    services: Services | null;
    constructor(eventSender: EventSender, storageService: IStorageService, serviceProfile: ServiceProfile, urlConfigs?: UrlConfigs);
    isBusy(): boolean;
    processEvent(event: EventPayload<object>, options?: {
        throwOnError?: boolean;
    }): Promise<void>;
    private processEventsRequested;
    private processWatcherStatsRequested;
    private processReportsRequested;
    private processAllWatchersDataRequested;
    private processRequestInputsDownload;
    private processStatisticsRequested;
    private processStatisticsForAddresses;
    private processChainPerformanceRequested;
    private processMyWatcherStatsRequested;
    private processMyWatcherStatsRequestedForAddresses;
    private extractChainTypes;
    private processActivePermits;
    downloadForChainPermitAddresses(addresses: string[], services: Services): Promise<void>;
    private downloadForChainPermitAddress;
    private sendPermitChangedEvent;
    private sendPermitsChangedEvent;
    downloadForActivePermitAddresses(allAddresses: string[], chainType: string, services: Services, permitTxsPromise?: Promise<void> | null): Promise<void>;
    private downloadForActivePermitAddress;
    private sendPermitsChangedEventForAddresses;
}
export declare const CreateProcessEventService: (eventSender: EventSender, storageService: IStorageService, serviceProfile: ServiceProfile, urlConfigs?: UrlConfigs) => ProcessEventService;
export { EventSender };
