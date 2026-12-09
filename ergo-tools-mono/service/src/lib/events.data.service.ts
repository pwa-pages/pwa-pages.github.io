import { IStorageService, rs_EventStoreName } from "./constants";
import { hotWalletAddress, permitBulkAddresses } from "./chain.service";
import { DataService } from "./data.service";
import { Event, EventType, findNativeToken, getChainTypeForRosenChain, getSignificantDecimals, TransactionItem } from "./models";
import { EventSender } from "./process.event.service";
import { PriceService } from "./price.service";
import { firstValueFrom } from "rxjs";
import { Utils } from "./utils";
import { PermitsDataService } from "./permits.data.service";

enum EventField {
  SourceTxId = 0,
  SourceChain = 1,
  DestinationChain = 2,
  SourceAddress = 3,
  DestinationAddress = 4,
  Amount = 5,
  BridgeFee = 6,
  NetworkFee = 7,
  SourceTokenId = 8,
  DestinationTokenId = 9,
  SourceBlockId = 10,
  SourceChainHeight = 11,
}

const EVENT_DATA_START_DATE = Date.UTC(2026, 6, 1);

export class EventsDataService extends DataService<Event> {
  override async getExistingData(transaction: TransactionItem): Promise<Event | null> {
    return await this.storageService.getDataById(rs_EventStoreName, transaction.id);
  }



  override async getData(): Promise<Event[] | null> {

    //var activePermits = await this.permitsDataService.getAdressPermits(true);

    //activePermits = activePermits ?? [];
    console.log(this.permitsDataService);

    return this.storageService.getData<Event>(rs_EventStoreName);
  }

  constructor(db: IStorageService, private priceService: PriceService, private permitsDataService: PermitsDataService,  private eventSender?: EventSender) {
    super(db);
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

        const fields: unknown = register.value?.data;
        if (!Array.isArray(fields) || fields.length <= EventField.SourceChainHeight) {
          throw new Error(
            `Invalid R5 event register in transaction ${transaction.id}, output ${output.boxId}, field ${Array.isArray(fields) ? fields.length : 'unavailable'} (type: ${Utils.runtimeType(fields)})`,
          );
        }

        const sourceTokenId = Utils.readTextField(fields[EventField.SourceTokenId], transaction.id, output.boxId, EventField.SourceTokenId);

        const sourceChain = Utils.readTextField(fields[EventField.SourceChain], transaction.id, output.boxId, EventField.SourceChain);
        const sourceChainType = getChainTypeForRosenChain(
          sourceChain,
        );

        const decimals = getSignificantDecimals(sourceChain, sourceTokenId);
        const amount = Utils.readNumericField(
          fields[EventField.Amount],
          transaction.id,
          output.boxId,
          EventField.Amount,
          sourceTokenId,
          sourceChain,
        );
        if (!Number.isFinite(amount)) {
          console.error(
            `Invalid amount (${amount}) for transaction ${transaction.id}, output ${output.boxId}`
          );
        }

        const roundedAmount =
          decimals === undefined ? amount : Number(amount.toFixed(decimals));

        const amountUSD = Math.round((await firstValueFrom(this.priceService.convert(
          roundedAmount,
          findNativeToken(sourceChain, sourceTokenId)?.tokenId ?? sourceTokenId,
          PriceService.USD
        )) + Number.EPSILON) * 100) / 100;

        const amountEUR = Math.round((await firstValueFrom(this.priceService.convert(
          roundedAmount,
          findNativeToken(sourceChain, sourceTokenId)?.tokenId ?? sourceTokenId,
          PriceService.EUR
        )) + Number.EPSILON) * 100) / 100;


        const destinationChain = getChainTypeForRosenChain(
          Utils.readTextField(fields[EventField.DestinationChain], transaction.id, output.boxId, EventField.DestinationChain),
        );


        var tokenId = Utils.readTextField(fields[EventField.SourceTokenId], transaction.id, output.boxId, EventField.SourceTokenId);
        const token = findNativeToken(sourceChain, tokenId);

        const event = new Event(
          sourceChainType,
          destinationChain,
          Utils.readTextField(fields[EventField.SourceAddress], transaction.id, output.boxId, EventField.SourceAddress),
          Utils.readTextField(fields[EventField.DestinationAddress], transaction.id, output.boxId, EventField.DestinationAddress),
          roundedAmount,
          Utils.readNumericField(fields[EventField.BridgeFee], transaction.id, output.boxId, EventField.BridgeFee, sourceTokenId, sourceChain),
          Utils.readTextField(fields[EventField.SourceTokenId], transaction.id, output.boxId, EventField.SourceTokenId),
          Utils.readTextField(fields[EventField.DestinationTokenId], transaction.id, output.boxId, EventField.DestinationTokenId),
          Utils.readNumericField(fields[EventField.NetworkFee], transaction.id, output.boxId, EventField.NetworkFee, sourceTokenId, sourceChain),
          transaction.id,
          amountUSD,
          amountEUR,
          eventDate,
          token?.name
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
