import { normalizeRosenAmount } from "./models";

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
