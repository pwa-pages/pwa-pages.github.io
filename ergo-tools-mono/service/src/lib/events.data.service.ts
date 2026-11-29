import { IStorageService, rs_EventStoreName } from "./constants";
import { hotWalletAddress, permitBulkAddresses } from "./chain.service";
import { DataService } from "./data.service";
import { Event, EventType, TransactionItem } from "./models";
import { EventSender } from "./process.event.service";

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

function runtimeType(value: unknown): string {
  if (value === null) return 'null';
  if (value instanceof Uint8Array) return 'Uint8Array';
  if (Array.isArray(value)) return 'Array';
  return typeof value;
}

function isByteArray(value: unknown): value is number[] {
  return Array.isArray(value) &&
    Array.from(value).every((byte: unknown) =>
      typeof byte === 'number' && Number.isInteger(byte) && byte >= 0 && byte <= 255,
    );
}

export class EventsDataService extends DataService<Event> {
  override async getExistingData(transaction: TransactionItem): Promise<Event | null> {
    return await this.storageService.getDataById(rs_EventStoreName, transaction.id);
  }

  

  override getData(): Promise<Event[] | null> {
    return this.storageService.getData<Event>(rs_EventStoreName);
  }

  constructor(db: IStorageService, private eventSender?: EventSender) {
    super(db);
  }

  override async allDataAvailable(address: string): Promise<void> {
    await this.eventSender?.sendEvent({
      type: EventType.AllEventsAvaialable,
      data: address,
    });
  }

  override getDataType(): string {
    return 'event';
  }

  override async addData(
    _address: string,
    transactions: TransactionItem[]
  ): Promise<void> {
    const events: Event[] = [];

    for (const transaction of transactions) {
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
            `Invalid R5 event register in transaction ${transaction.id}, output ${output.boxId}, field ${Array.isArray(fields) ? fields.length : 'unavailable'} (type: ${runtimeType(fields)})`,
          );
        }

        const event = new Event(
          this.readTextField(fields[EventField.SourceTxId], transaction.id, output.boxId, EventField.SourceTxId),
          this.readTextField(fields[EventField.SourceChain], transaction.id, output.boxId, EventField.SourceChain),
          this.readTextField(fields[EventField.DestinationChain], transaction.id, output.boxId, EventField.DestinationChain),
          this.readTextField(fields[EventField.SourceAddress], transaction.id, output.boxId, EventField.SourceAddress),
          this.readTextField(fields[EventField.DestinationAddress], transaction.id, output.boxId, EventField.DestinationAddress),
          this.readNumericField(fields[EventField.Amount], transaction.id, output.boxId, EventField.Amount),
          this.readNumericField(fields[EventField.BridgeFee], transaction.id, output.boxId, EventField.BridgeFee),
          this.readTextField(fields[EventField.SourceTokenId], transaction.id, output.boxId, EventField.SourceTokenId),
          this.readTextField(fields[EventField.DestinationTokenId], transaction.id, output.boxId, EventField.DestinationTokenId),
          this.readTextField(fields[EventField.SourceBlockId], transaction.id, output.boxId, EventField.SourceBlockId),
          this.readNumericField(fields[EventField.NetworkFee], transaction.id, output.boxId, EventField.NetworkFee),
          this.readNumericField(fields[EventField.SourceChainHeight], transaction.id, output.boxId, EventField.SourceChainHeight),
          transaction.id,
        );
        events.push(event);
        break;
      }
    }

    await this.storageService.addData(rs_EventStoreName, events);
  }

  override getMaxDownloadDateDifference(): number {
    return 30 * 24 * 60 * 60 * 1000;
  }

  private readTextField(
    value: unknown,
    transactionId: string,
    boxId: string,
    fieldIndex: number,
  ): string {
    if (typeof value === 'string') {
      return value;
    }
    if (value instanceof Uint8Array || isByteArray(value)) {
      return new TextDecoder().decode(Uint8Array.from(value));
    }
    throw new Error(
      `Invalid R5 text field ${fieldIndex} in transaction ${transactionId}, output ${boxId} (type: ${runtimeType(value)})`,
    );
  }

  private readNumericField(
    value: unknown,
    transactionId: string,
    boxId: string,
    fieldIndex: number,
  ): number {
    let decoded: bigint | undefined;
    if (typeof value === 'number' && Number.isSafeInteger(value)) {
      decoded = BigInt(value);
    } else if (typeof value === 'bigint') {
      decoded = value;
    } else if (typeof value === 'string') {
      const hex = value.replace(/^0x/i, '');
      if (hex.length > 0 && hex.length % 2 === 0 && /^[0-9a-f]+$/i.test(hex)) {
        decoded = BigInt(`0x${hex}`);
      }
    } else if ((value instanceof Uint8Array || isByteArray(value)) && value.length > 0) {
      decoded = 0n;
      for (const byte of value) {
        decoded = decoded * 256n + BigInt(byte);
      }
    }
    if (decoded !== undefined &&
        decoded >= BigInt(Number.MIN_SAFE_INTEGER) &&
        decoded <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return Number(decoded);
    }
    throw new Error(
      `Invalid R5 numeric field ${fieldIndex} in transaction ${transactionId}, output ${boxId} (type: ${runtimeType(value)}; malformed or outside the safe integer range)`,
    );
  }

}
