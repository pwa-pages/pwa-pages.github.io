import { permitTriggerAddresses, hotWalletAddress, ChainType, permitAddresses, permitBulkAddresses, getActiveChainTypes } from "./chain.service";
import { globalUrlConfigs, IStorageService, UrlAction, UrlConfigs } from "./constants";
import { PermitInfo, EventType } from "./models";
import { createServices, EventPayload, EventSender, Services } from "./service.factory";

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export class ServiceWorkerEventSender implements EventSender {
  async sendEvent<T>(event: EventPayload<T>): Promise<void> {
    const clientsList = await (
      self as any
    ).clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    for (const client of clientsList) {
      client.postMessage(event);
    }
  }
}

export enum ServiceProfile {
  MCP,
  ANGULAR,
  ANGULAR_ELEMENTS,
  SERVICE_WORKER
}

export class ProcessEventService {
  services: Services | null = null;
  constructor(private eventSender: EventSender, private storageService: IStorageService, private serviceProfile: ServiceProfile, private urlConfigs: UrlConfigs = globalUrlConfigs) { }


  public isBusy(): boolean {
    return this.services?.downloadService.isBusy() ?? false;
  }

  public async processEvent(
    event: EventPayload<object>,
    options?: { throwOnError?: boolean },
  ) {
    try {
      if (
        event.type === EventType.StatisticsRequested ||
        event.type === EventType.ChainPerformanceRequested ||
        event.type === EventType.MyWatcherStatsRequested ||
        event.type === EventType.RequestInputsDownload ||
        event.type === EventType.ReportsRequested ||
        event.type === EventType.WatcherStatsRequested ||
        event.type === EventType.EventsRequested ||
        event.type === EventType.AllWatchersDataRequested
      ) {

        if (!this.services) {
          this.services = await createServices(this.eventSender, this.storageService, this.serviceProfile, this.urlConfigs);
        }

        switch (event.type) {
          case EventType.RequestInputsDownload:
            await this.processRequestInputsDownload(event, this.services);
            break;
          case EventType.StatisticsRequested:
            await this.processStatisticsRequested(this.services);
            break;
          case EventType.MyWatcherStatsRequested:
            await this.processMyWatcherStatsRequested(event, this.services);
            break;
          case EventType.ChainPerformanceRequested:
            await this.processChainPerformanceRequested(this.services);
            break;
          case EventType.ReportsRequested:
            await this.processReportsRequested(event, this.services);
            break;
          case EventType.WatcherStatsRequested:
            await this.processWatcherStatsRequested(this.services);
            break;
          case EventType.EventsRequested:
            await this.processEventsRequested(this.services);
            break;
          case EventType.AllWatchersDataRequested:
            await this.processAllWatchersDataRequested(this.services);
            break;
        }
      }
    } catch (error) {
      console.error(
        'Error initializing IndexedDB or downloading addresses:',
        error,
      );
      if (options?.throwOnError) {
        throw error;
      }
    }
  }

  private async processEventsRequested(services: Services) {
    const sendEventsChanged = async (includeEmpty = false) => {
      const events = await services.eventsDataService.getData();
      if (!includeEmpty && (!events || events.length === 0)) return;
      await this.eventSender.sendEvent({
        type: EventType.EventsChanged,
        data: events,
      });
    };

    await sendEventsChanged();
    const addresses = [...new Set(
      Object.values(permitBulkAddresses).filter((address): address is string => !!address),
    )];

    await this.processActivePermits(
        new Set(getActiveChainTypes()),
        services,
        addresses,
        sendEventsChanged(true)
      ); 

    await sendEventsChanged(true);

    const results = await Promise.allSettled(
      addresses.map((address) => services.downloadEventsService.downloadForAddress(
        address,
        services.downloadService.getUrlConfigs(UrlAction.PermitBulkTransactions),
        () => sendEventsChanged(),
        { throwOnError: true },
      )),
    );
    const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failures.length > 0) {
      throw new AggregateError(failures.map((failure) => failure.reason), 'Failed to download events for one or more bulk addresses');
    }
    await sendEventsChanged(true);

    
  }


  private async processWatcherStatsRequested(services: Services) {
    console.log(
      'Rosen service worker received WatcherStatsRequested initiating syncing of data by downloading from blockchain',
    );

    await services.watchersDataService.download();
  }

  private async processReportsRequested(
    event: EventPayload<object>,
    services: Services,
  ) {

    if (event.data && typeof event.data === 'string') {
      var chainType = event.data as unknown as string;
      for (const [addressChainType, address] of Object.entries(
        permitTriggerAddresses,
      )) {
        if (addressChainType === chainType && address != null) {

          var performances = await services.reportsDataService.getWatcherPerformanceByChainType();

          await this.eventSender?.sendEvent({
            type: EventType.ReportsChanged,
            data: performances,
          });

          await services.downloadReportsService.downloadForAddress(
            address,
            services.downloadService.getUrlConfigs(UrlAction.PermitTriggerTransactions),
          );
          performances = await services.reportsDataService.getWatcherPerformanceByChainType();

          await this.eventSender?.sendEvent({
            type: EventType.ReportsChanged,
            data: performances,
          });
        }
      }
    }
  }

  private async processAllWatchersDataRequested(
    services: Services,
  ) {

      const performancesByAddress = await Promise.all(
        Object.entries(permitTriggerAddresses).map(async ([_, address]) => {
          if (address != null) {
            let performances = await services.reportsDataService.getWatcherPerformanceByChainType();

            await this.eventSender?.sendEvent({
              type: EventType.ReportsChanged,
              data: performances,
            });

            await services.downloadReportsService.downloadForAddress(
              address,
              services.downloadService.getUrlConfigs(UrlAction.PermitTriggerTransactions),
            );
            performances = await services.reportsDataService.getWatcherPerformanceByChainType();

            await this.eventSender?.sendEvent({
              type: EventType.ReportsChanged,
              data: performances,
            });

            return performances;
          }
          return undefined;
        }),
      );
      const watcherAddresses = [
        ...new Set(
          performancesByAddress
            .flatMap((performances) =>
              Object.values(performances?.watcherPerformances ?? {}),
            )
            .flatMap((performanceByMonth) => Object.values(performanceByMonth))
            .flatMap((addressStats) =>
              addressStats.map((stat) => stat.address?.address),
            )
            .filter(
              (address): address is string =>
                address !== undefined && address !== '',
            ),
        ),
      ];

      await this.processStatisticsForAddresses(services, watcherAddresses);
      await this.processMyWatcherStatsRequestedForAddresses(watcherAddresses, services);
  }


  private async processRequestInputsDownload(
    event: EventPayload<object>,
    services: Services,
  ) {
    console.log(
      'Rosen service worker received RequestInputsDownload initiating syncing of data by downloading from blockchain, event.data: ' +
      event.data,
    );

    var inputs = await services.rewardDataService.getSortedInputs();
    const addressCharts = await services.chartService.getAddressCharts(
      inputs
    );

    await this.eventSender?.sendEvent({
      type: EventType.AddressChartChanged,
      data: addressCharts,
    });


    this.eventSender?.sendEvent({
      type: EventType.InputsChanged,
      data: inputs,
    });

    if (event.data && typeof event.data === 'string') {
      await services.downloadService.downloadForAddress(
        event.data as unknown as string,
        services.downloadService.getUrlConfigs(UrlAction.StatisticsTransactions),
      );
    } else {
      await services.downloadService.downloadForAddresses(services.downloadService.getUrlConfigs(UrlAction.StatisticsTransactions));
    }
  }

  private async processStatisticsRequested(services: Services) {
    console.log(
      'Rosen service worker received StatisticsScreenLoaded initiating syncing of data by downloading from blockchain',
    );

    const inputs = await services.rewardDataService.getSortedInputs();
    await this.eventSender?.sendEvent({
      type: EventType.InputsChanged,
      data: inputs,
    });

    await services.downloadService.downloadForAddresses(services.downloadService.getUrlConfigs(UrlAction.StatisticsTransactions));
    await services.rewardDataService.sendUpdateEvents();
  }

  private async processStatisticsForAddresses(services: Services, addresses: string[]) {
    console.log(
      'Rosen service worker received StatisticsScreenLoaded initiating syncing of data by downloading from blockchain',
    );

    const inputs = await services.rewardDataService.getSortedInputs();
    await this.eventSender?.sendEvent({
      type: EventType.InputsChanged,
      data: inputs,
    });

    await services.downloadService.downloadForAddresses(services.downloadService.getUrlConfigs(UrlAction.StatisticsTransactions), addresses);
  }

  private async processChainPerformanceRequested(
    services: Services,
  ) {
    console.log('Rosen service worker received PerformanceScreenLoaded');

    console.log('Downloading perftxs.');
    const perfTxs = await services.chainPerformanceDataService.getPerfTxs();

    await this.eventSender?.sendEvent({
      type: EventType.ChainPerfChartChanged,
      data: perfTxs,
    });

    await services.downloadPerfService.downloadForAddress(hotWalletAddress, services.downloadService.getUrlConfigs(UrlAction.StatisticsTransactions));
  }

  private async processMyWatcherStatsRequested(
    event: EventPayload<object>,
    services: Services,
  ) {
    const { addresses } = event.data as { addresses: string[] };
    await this.processMyWatcherStatsRequestedForAddresses(addresses, services);
  }

  private async processMyWatcherStatsRequestedForAddresses(
    addresses: string[],
    services: Services,
  ) {
    console.log(
      'Rosen service worker received MyWatcherStatsRequested initiating syncing of data by downloading from blockchain',
    );

    const permits = await services.myWatcherDataService.getAdressPermits(addresses);
    const chainTypes = this.extractChainTypes(permits, addresses);
    await this.sendPermitsChangedEvent(permits);

    if (chainTypes.size === 0) {
      await this.downloadForChainPermitAddresses(addresses, services);
      const updatedPermits = await this.sendPermitChangedEvent(
        services,
        addresses,
      );
      const updatedChainTypes = this.extractChainTypes(
        updatedPermits,
        addresses,
      );
      await this.processActivePermits(
        updatedChainTypes,
        services,
        addresses,
      );

      await this.eventSender?.sendEvent({
        type: EventType.MyWatcherStatsRequestFinished,
        data: addresses,
      });

      return;
    }

    await this.processActivePermits(chainTypes, services, addresses);
    await this.downloadForChainPermitAddresses(addresses, services);
    await this.sendPermitChangedEvent(services, addresses);

    const updatedPermits =
      await services.myWatcherDataService.getAdressPermits(addresses);
    const updatedChainTypes = this.extractChainTypes(
      updatedPermits,
      addresses,
    );

    const chainTypesChanged =
      updatedChainTypes.size !== chainTypes.size ||
      [...updatedChainTypes].some((chainType) => !chainTypes.has(chainType));

    if (chainTypesChanged) {
      await this.processActivePermits(
        updatedChainTypes,
        services,
        addresses,
      );
    }

    await this.eventSender?.sendEvent({
      type: EventType.MyWatcherStatsRequestFinished,
      data: addresses,
    });
  }

  private extractChainTypes(permits: PermitInfo[], addresses: string[]) {
    const chainTypes = new Set<ChainType>();
    for (const permit of Object.values(permits)) {
      if (permit && permit.chainType && addresses.includes(permit.address)) {
        chainTypes.add(permit.chainType);
      }
    }
    return chainTypes;
  }

  private async processActivePermits(
    chainTypes: Set<ChainType>,
    services: Services,
    addresses: string[],
    permitTxsPromise: Promise<void> | null = null
  ) {
    await Promise.all(
      Array.from(chainTypes).map(async (chainType) => {
        await services.permitsDataService.downloadOpenBoxes(chainType!);
      }),
    );

    await this.sendPermitChangedEvent(services, addresses);

    await Promise.all(
      Array.from(chainTypes).map(async (chainType) => {
        await this.downloadForActivePermitAddresses(
          addresses,
          chainType!,
          services,
          permitTxsPromise
        );
      }),
    );

    await this.sendPermitChangedEvent(services, addresses);
  }

  async downloadForChainPermitAddresses(
    addresses: string[],
    services: Services,
  ): Promise<void> {
    const permitAddressEntries = Object.entries(permitAddresses).filter(
      ([, address]) => address != null,
    );

    await Promise.all(
      permitAddressEntries.map(([chainType, address]) =>
        this.downloadForChainPermitAddress(
          addresses,
          chainType,
          address as string,
          services,
        ),
      ),
    );
  }

  private async downloadForChainPermitAddress(
    addresses: string[],
    chainType: string,
    address: string,
    services: Services,
  ): Promise<void> {
    await services.downloadMyWatchersService.downloadForAddress(address, services.downloadService.getUrlConfigs(UrlAction.PermitTransactions));

    const permits = await services.myWatcherDataService.getAdressPermits(addresses);

    await this.eventSender?.sendEvent({
      type: EventType.PermitsChanged,
      data: permits,
    });

    await this.eventSender?.sendEvent({
      type: EventType.AddressPermitsDownloaded,
      data: chainType,
    });
  }


  private async sendPermitChangedEvent(
    services: Services,
    addresses: string[],
  ) {
    const permits = await services.myWatcherDataService.getAdressPermits(addresses);

    await this.eventSender?.sendEvent({
      type: EventType.PermitsChanged,
      data: permits,
    });
    return permits;
  }

  private async sendPermitsChangedEvent(permits: PermitInfo[]) {
    await this.eventSender?.sendEvent({
      type: EventType.PermitsChanged,
      data: permits,
    });
  }

  async downloadForActivePermitAddresses(
    allAddresses: string[],
    chainType: string,
    services: Services,
    permitTxsPromise: Promise<void> | null = null,
  ): Promise<void> {
    const addresses: string[] = [];
    for (const [addressChainType, address] of Object.entries(
      permitTriggerAddresses,
    )) {
      if (addressChainType === chainType && address != null) {
        addresses.push(address);
      }
    }

    await Promise.all(
      addresses.map((address) =>
        this.downloadForActivePermitAddress(allAddresses, address, services, permitTxsPromise),
      ),
    );
  }

  private async downloadForActivePermitAddress(
    allAddresses: string[],
    address: string,
    services: Services,
    permitTxsPromise: Promise<void> | null = null,
  ): Promise<void> {

    if (permitTxsPromise == null) {
      permitTxsPromise =  this.sendPermitsChangedEventForAddresses(services, allAddresses);
    }

    await services.downloadActivePermitsService.downloadForAddress(
      address,
      services.downloadService.getUrlConfigs(UrlAction.PermitTriggerTransactions),
     () => permitTxsPromise,
    );
  }

  private async sendPermitsChangedEventForAddresses(
    services: Services,
    addresses: string[],
  ): Promise<void> {
    const permits = await services.myWatcherDataService.getAdressPermits(addresses);
    await this.eventSender?.sendEvent({
      type: EventType.PermitsChanged,
      data: permits,
    });
  }

}

export const CreateProcessEventService = (
  eventSender: EventSender,
  storageService: IStorageService,
  serviceProfile: ServiceProfile,
  urlConfigs: UrlConfigs = globalUrlConfigs
): ProcessEventService => {
  return new ProcessEventService(eventSender, storageService, serviceProfile, urlConfigs);
}
export { EventSender };
