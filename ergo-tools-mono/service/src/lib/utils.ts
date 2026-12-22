import { firstValueFrom } from "rxjs";
import { PriceService } from "./price.service";
import {
  AdditionalRegisters,
  Event,
  EventStatus,
  findNativeToken,
  getChainTypeForRosenChain,
  getSignificantDecimals,
  normalizeRosenAmount,
  Register,
  Input,
  Output,
  TransactionItem,
} from "./models";


function initializeBoxRegisters(
  registers: AdditionalRegisters | null
): void {
  if (!registers) return;

  for (const key of Object.keys(registers)) {
    const id = key as keyof AdditionalRegisters;
    const register = registers[id];

    if (typeof register === 'string') {
      registers[id] = new Register(register);
    } else if (register && !(register instanceof Register)) {
      registers[id] = new Register(
        (register as Register).serializedValue
      );
    }
  }
}

export function initializeInputRegisters(inputs: Input[]): void {
  for (const input of inputs) {
    initializeBoxRegisters(input.additionalRegisters);
  }
}

export function initializeOutputRegisters(outputs: Output[]): void {
  for (const output of outputs) {
    initializeBoxRegisters(output.additionalRegisters);
  }
}

export function initializeTransactionRegisters(
  transactions: TransactionItem[]
): TransactionItem[] {
  for (const tx of transactions) {
    initializeInputRegisters(tx.inputs);
    initializeOutputRegisters(tx.outputs);
  }

  return transactions;
}

export class Utils {
  public static runtimeType(value: unknown): string {
    if (value === null) return 'null';
    if (value instanceof Uint8Array) return 'Uint8Array';
    if (Array.isArray(value)) return 'Array';
    return typeof value;
  }

  public static readTextField(
    value: unknown,
    transactionId: string,
    boxId: string,
    fieldIndex: number,
  ): string {
    if (typeof value === 'string') {
      return value;
    }
    if (value instanceof Uint8Array || this.isByteArray(value)) {
      return new TextDecoder().decode(Uint8Array.from(value));
    }
    throw new Error(
      `Invalid R5 text field ${fieldIndex} in transaction ${transactionId}, output ${boxId} (type: ${this.runtimeType(value)})`,
    );
  }

  public static readNumericField(
    value: unknown,
    transactionId: string,
    boxId: string,
    fieldIndex: number,
    sourceTokenId: string,
    sourceChain: string,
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
    } else if ((value instanceof Uint8Array || this.isByteArray(value)) && value.length > 0) {
      decoded = 0n;
      for (const byte of value) {
        decoded = decoded * 256n + BigInt(byte);
      }
    }

    if (decoded !== undefined &&
        decoded >= BigInt(Number.MIN_SAFE_INTEGER) &&
        decoded <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return normalizeRosenAmount(
        Number(decoded),
        sourceChain,
        sourceTokenId
      );
    }
    throw new Error(
      `Invalid R5 numeric field ${fieldIndex} in transaction ${transactionId}, output ${boxId} (type: ${this.runtimeType(value)}; malformed or outside the safe integer range)`,
    );
  }

  private static isByteArray(value: unknown): value is number[] {
    return Array.isArray(value) &&
      Array.from(value).every((byte: unknown) =>
        typeof byte === 'number' && Number.isInteger(byte) && byte >= 0 && byte <= 255,
      );
  }
}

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

export class EventUtils {
  constructor(private readonly priceService: PriceService) {}

  public async getEvent(
    register: Register,
    transactionId: string,
    outputBoxId: string,
    eventDate: Date,
    status: EventStatus,
  ): Promise<Event> {
    const fields: unknown = register.value?.data;
    if (!Array.isArray(fields) || fields.length <= EventField.SourceChainHeight) {
      throw new Error(
        `Invalid R5 event register in transaction ${transactionId}, output ${outputBoxId}, field ${Array.isArray(fields) ? fields.length : 'unavailable'} (type: ${Utils.runtimeType(fields)})`,
      );
    }

    const sourceTokenId = Utils.readTextField(
      fields[EventField.SourceTokenId],
      transactionId,
      outputBoxId,
      EventField.SourceTokenId,
    );
    const sourceChain = Utils.readTextField(
      fields[EventField.SourceChain],
      transactionId,
      outputBoxId,
      EventField.SourceChain,
    );
    const sourceChainType = getChainTypeForRosenChain(sourceChain);
    const decimals = getSignificantDecimals(sourceChain, sourceTokenId);
    const amount = Utils.readNumericField(
      fields[EventField.Amount],
      transactionId,
      outputBoxId,
      EventField.Amount,
      sourceTokenId,
      sourceChain,
    );
    if (!Number.isFinite(amount)) {
      console.error(
        `Invalid amount (${amount}) for transaction ${transactionId}, output ${outputBoxId}`,
      );
    }

    const roundedAmount =
      decimals === undefined ? amount : Number(amount.toFixed(decimals));
    const priceTokenId =
      findNativeToken(sourceChain, sourceTokenId)?.tokenId ?? sourceTokenId;
    const amountUSD =
      Math.round(
        ((await firstValueFrom(
          this.priceService.convert(
            roundedAmount,
            priceTokenId,
            PriceService.USD,
          ),
        )) +
          Number.EPSILON) *
          100,
      ) / 100;
    const amountEUR =
      Math.round(
        ((await firstValueFrom(
          this.priceService.convert(
            roundedAmount,
            priceTokenId,
            PriceService.EUR,
          ),
        )) +
          Number.EPSILON) *
          100,
      ) / 100;

    const destinationChain = getChainTypeForRosenChain(
      Utils.readTextField(
        fields[EventField.DestinationChain],
        transactionId,
        outputBoxId,
        EventField.DestinationChain,
      ),
    );
    const token = findNativeToken(sourceChain, sourceTokenId);

    return new Event(
      sourceChainType,
      destinationChain,
      Utils.readTextField(
        fields[EventField.SourceAddress],
        transactionId,
        outputBoxId,
        EventField.SourceAddress,
      ),
      Utils.readTextField(
        fields[EventField.DestinationAddress],
        transactionId,
        outputBoxId,
        EventField.DestinationAddress,
      ),
      roundedAmount,
      Utils.readNumericField(
        fields[EventField.BridgeFee],
        transactionId,
        outputBoxId,
        EventField.BridgeFee,
        sourceTokenId,
        sourceChain,
      ),
      sourceTokenId,
      Utils.readTextField(
        fields[EventField.DestinationTokenId],
        transactionId,
        outputBoxId,
        EventField.DestinationTokenId,
      ),
      Utils.readNumericField(
        fields[EventField.NetworkFee],
        transactionId,
        outputBoxId,
        EventField.NetworkFee,
        sourceTokenId,
        sourceChain,
      ),
      transactionId,
      amountUSD,
      amountEUR,
      eventDate,
      token?.name,
      status
    );
  }
}
