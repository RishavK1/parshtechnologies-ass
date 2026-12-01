import { requireValue } from "../shared/errors.ts";
import { decimalString, moneyString, roundDivide, SCALE, units } from "../shared/money.ts";

export type PriceInput = {
  quantity: string;
  moq: string;
  packSize: string;
  tiers: { min_quantity: string; unit_price: string }[];
  adjustments: string[];
  taxBps: number;
  taxInclusive: boolean;
  commissionBps: number;
};

export function calculatePrice(input: PriceInput) {
  const quantity = units(input.quantity);
  const moq = units(input.moq);
  const pack = units(input.packSize);
  requireValue(quantity > 0n && moq > 0n && pack > 0n, 422, "INVALID_QUANTITY", "Quantity, MOQ and pack size must be positive.");
  requireValue(quantity >= moq, 422, "BELOW_MOQ", `Minimum order quantity is ${input.moq}.`);
  requireValue(quantity % pack === 0n, 422, "PACK_MULTIPLE", `Quantity must be a multiple of ${input.packSize}.`);
  requireValue(Number.isInteger(input.taxBps) && input.taxBps >= 0 && input.taxBps <= 10000 &&
    Number.isInteger(input.commissionBps) && input.commissionBps >= 0 && input.commissionBps <= 10000,
  422, "INVALID_RATE", "Tax and commission must be valid basis-point rates.");
  const tiers = [...input.tiers].sort((a, b) => units(a.min_quantity) < units(b.min_quantity) ? -1 : 1);
  let selected: PriceInput["tiers"][number] | undefined;
  for (const tier of tiers) if (units(tier.min_quantity) <= quantity) selected = tier;
  requireValue(selected, 422, "NO_ELIGIBLE_TIER", "No price tier covers this quantity.");
  const unitPrice = units(selected.unit_price) + input.adjustments.reduce((sum, amount) => sum + units(amount), 0n);
  const pricedSubtotal = roundDivide(unitPrice * quantity * 100n, SCALE * SCALE);
  let subtotal: bigint;
  let tax: bigint;
  let total: bigint;
  if (input.taxInclusive) {
    total = pricedSubtotal;
    subtotal = roundDivide(total * 10000n, 10000n + BigInt(input.taxBps));
    tax = total - subtotal;
  } else {
    subtotal = pricedSubtotal;
    tax = roundDivide(subtotal * BigInt(input.taxBps), 10000n);
    total = subtotal + tax;
  }
  requireValue(total <= 99999999999999n, 422, "TOTAL_TOO_LARGE", "Reduce quantity or split the order.");
  const commission = roundDivide(subtotal * BigInt(input.commissionBps), 10000n);
  const exclusiveUnit = input.taxInclusive ? roundDivide(unitPrice * 10000n, 10000n + BigInt(input.taxBps)) : unitPrice;
  const inclusiveUnit = input.taxInclusive ? unitPrice : roundDivide(unitPrice * (10000n + BigInt(input.taxBps)), 10000n);
  return {
    quantity: decimalString(quantity),
    unit_price: decimalString(unitPrice),
    unit_price_exclusive: decimalString(exclusiveUnit),
    unit_price_inclusive: decimalString(inclusiveUnit),
    tier_min_quantity: selected.min_quantity,
    subtotal: moneyString(subtotal),
    tax: moneyString(tax),
    total: moneyString(total),
    commission: moneyString(commission),
    supplier_merchandise_payable: moneyString(total - commission),
  };
}
