import { ApiError } from "./errors.ts";

// Four decimal places are enough for wholesale units without floating-point drift.
export const SCALE = 10000n;
const MAX = 99999999999999n;

export function units(value: string): bigint {
  if (!/^(0|[1-9]\d{0,9})(\.\d{1,4})?$/.test(value)) {
    throw new ApiError(422, "INVALID_DECIMAL", "Use a decimal string with up to four places.");
  }
  const [whole, fraction = ""] = value.split(".");
  const result = BigInt(whole) * SCALE + BigInt(fraction.padEnd(4, "0"));
  if (result > MAX) throw new ApiError(422, "AMOUNT_TOO_LARGE", "The amount is too large.");
  return result;
}

export function roundDivide(value: bigint, divisor: bigint): bigint {
  if (value < 0n || divisor <= 0n) throw new Error("roundDivide expects non-negative values.");
  return (value + divisor / 2n) / divisor;
}

export function decimalString(value: bigint): string {
  return `${value / SCALE}.${(value % SCALE).toString().padStart(4, "0")}`;
}

export function moneyString(paise: bigint): string {
  return `${paise / 100n}.${(paise % 100n).toString().padStart(2, "0")}`;
}
