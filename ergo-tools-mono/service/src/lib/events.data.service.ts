import { IStorageService, rs_EventStoreName } from "./constants";
import { hotWalletAddress, permitBulkAddresses } from "./chain.service";
import { DataService } from "./data.service";
import { Event, EventStatus, EventType, TransactionItem } from "./models";
import { EventSender } from "./process.event.service";
import { PriceService } from "./price.service";
import { EventUtils } from "./utils";
import { PermitsDataService } from "./permits.data.service";

const EVENT_DATA_START_DATE = Date.UTC(2026, 6, 1);

export class EventsDataService extends DataService<Event> {
  private readonly eventUtils: EventUtils;

  override async getExistingData(transaction: TransactionItem): Promise<Event | null> {
    return await this.storageService.getDataById(rs_EventStoreName, transaction.id);
  }



  override async getData(): Promise<Event[] | null> {

     var activePermits = await this.permitsDataService.getAdressPermits(true, true);


    const events: Event[] = [];
    const seenEventIds = new Set<string>();

    const addEvent = (event: Event) => {
      if (event.id != null) {
        if (seenEventIds.has(event.id)) {
          return;
        }
        seenEventIds.add(event.id);
      }
      if(event.sourceChain){
        events.push(event);
      }
      
    };

    for (const permit of activePermits) {
      if (permit.event) {
        addEvent(permit.event);
      }
    }

    for (const event of await this.storageService.getData<Event>(rs_EventStoreName)) {
      addEvent(event);
    }

    return events;
  }

  constructor(db: IStorageService, priceService: PriceService, private permitsDataService: PermitsDataService, private eventSender?: EventSender) {
    super(db);
    this.eventUtils = new EventUtils(priceService);
  }

  override async allDataAvailable(address: string): Promise<void> {
    await this.eventSender?.sendEvent({
      type: EventType.AllEventsAvailable,
      data: address,
    });
  }

  override getDataType(): string {
    return 'event';
  }

  override shouldDownload(date: Date): boolean {
    return date.getTime() >= EVENT_DATA_START_DATE;
  }

  override async addData(
    _address: string,
    transactions: TransactionItem[]
  ): Promise<void> {
    const events: Event[] = [];

    for (const transaction of transactions) {

      if (new Date(transaction.timestamp).setUTCHours(0, 0, 0, 0) < new Date(EVENT_DATA_START_DATE).setUTCHours(0, 0, 0, 0)) {
        continue;
      }

      const eventDate = new Date(transaction.timestamp);

      for (const output of transaction.outputs) {
        if (output.address !== hotWalletAddress) {
          continue;
        }


        const register = transaction.inputs.find((input) =>
          Object.values(permitBulkAddresses).includes(input.address),
        )?.additionalRegisters?.R5;
        if (!register) {
          continue;
        }

        const event = await this.eventUtils.getEvent(
          register,
          transaction.id,
          output.boxId,
          eventDate,
          EventStatus.Completed
        );
        events.push(event);
        break;
      }
    }

    if (events.length > 0) {
      await this.storageService.addData(rs_EventStoreName, events);
    }
  }

  override getMaxDownloadDateDifference(): number {
    return 30 * 24 * 60 * 60 * 1000;
  }


}
