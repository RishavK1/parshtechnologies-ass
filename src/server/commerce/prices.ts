import { z } from "zod";
import type { Context } from "../http/router.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { one } from "../shared/queries.ts";
import { attributes, decimal, id, positiveDecimal } from "../shared/validation.ts";
import { configurationKey, validateConfiguration } from "../catalogue/configuration.ts";
import { definitionSchema } from "../catalogue/schemas.ts";
import { effectiveRules } from "../catalogue/products.ts";
import { calculatePrice } from "../pricing/calculate.ts";
import { moneyString, roundDivide, units } from "../shared/money.ts";

export const lineInput = z.object({ product_id: id, quantity: positiveDecimal, configuration: attributes }).strict();
export const linesInput = z.array(lineInput).min(1).max(50).refine(lines =>
  new Set(lines.map(line => `${line.product_id}:${configurationKey(line.configuration)}`)).size === lines.length, "Combine duplicate product configurations.");
export type LineInput = z.infer<typeof lineInput>;
export type LineSnapshot = LineInput & {
  supplier_id: string; category_id: string; schema_id: string; name: string; sku: string; unit: string;
  inventory_mode: string; stock_key: string; tax_bps: number; tax_inclusive: boolean;
  unit_price: string; subtotal: string; tax: string; total: string; commission: string;
  commission_bps: number; supplier_merchandise_payable: string;
};
export type Snapshot = {
  items: LineSnapshot[]; currency: "INR"; subtotal: string; tax: string; total: string;
  commission: string; supplier_payable: string; delivery_fee: string; delivery_tax: string;
  delivery_tax_bps: number;
  buyer_business: { id: string; name: string; tax_id: string | null; tax_display: string };
  supplier_business: { id: string; name: string; tax_id: string | null };
};

export function paise(value: string): bigint { return roundDivide(units(value), 100n); }
export async function stockAvailability(ctx: Context, line: LineSnapshot) {
  const result = line.inventory_mode === "none" ? null : await one(ctx.db,
    "SELECT market_private.available_stock($1,$2)::text AS quantity", [line.product_id, line.stock_key]);
  const quantity = line.inventory_mode === "none" ? null : result?.quantity ?? "0";
  return { available_quantity: quantity as string | null, in_stock: quantity === null || units(quantity) >= units(line.quantity) };
}

export async function productConfiguration(ctx: Context, line: LineInput) {
  const product = await one(ctx.db, `SELECT p.* FROM market.products p JOIN market.categories c ON c.id=p.category_id
    WHERE p.id=$1 AND p.state='published' AND c.active AND market_private.supplier_live(p.supplier_id)`, [line.product_id]);
  const schema = await one(ctx.db, "SELECT definitions FROM market.attribute_schemas WHERE id=$1", [product.schema_id]);
  validateConfiguration(parse(definitionSchema, schema.definitions), product.allowed_options, product.excluded_combinations, line.configuration);
  return product;
}

export async function priceLine(ctx: Context, line: LineInput, negotiatedUnit?: string): Promise<LineSnapshot> {
  const product = await productConfiguration(ctx, line);
  const rules = await effectiveRules(ctx.db, product);
  const tiers = negotiatedUnit === undefined
    ? (await ctx.db.query("SELECT min_quantity,unit_price FROM market.price_tiers WHERE product_id=$1 ORDER BY min_quantity", [product.id])).rows
    : [{ min_quantity: rules.moq, unit_price: negotiatedUnit }];
  const rate = await one(ctx.db, "SELECT market_private.commission_rate($1,$2) AS rate", [product.supplier_id, product.category_id]);
  requireValue(rate.rate !== null, 503, "COMMISSION_NOT_CONFIGURED", "Commission configuration is missing.");
  const result = calculatePrice({
    quantity: line.quantity, moq: rules.moq, packSize: rules.pack_size, tiers,
    adjustments: negotiatedUnit === undefined ? Object.entries(line.configuration).map(([key, value]) => {
      const options = Object.hasOwn(product.option_adjustments, key) ? product.option_adjustments[key] : {};
      return Object.hasOwn(options, value) ? options[value] : "0";
    }) : [],
    taxBps: product.tax_bps, taxInclusive: product.tax_inclusive, commissionBps: rate.rate,
  });
  return {
    ...line, quantity: result.quantity, supplier_id: product.supplier_id, category_id: product.category_id,
    schema_id: product.schema_id, name: product.name, sku: product.sku, unit: product.unit,
    inventory_mode: product.inventory_mode, stock_key: product.inventory_mode === "product" ? "base" : configurationKey(line.configuration),
    tax_bps: product.tax_bps, tax_inclusive: product.tax_inclusive,
    unit_price: result.unit_price, subtotal: result.subtotal, tax: result.tax, total: result.total,
    commission: result.commission, commission_bps: rate.rate, supplier_merchandise_payable: result.supplier_merchandise_payable,
  };
}

export async function makeSnapshot(ctx: Context, buyerId: string, lines: LineInput[], negotiated?: Record<string, string>, delivery?: { fee: string; tax_bps: number }): Promise<Snapshot> {
  const items: LineSnapshot[] = [];
  for (const line of lines) items.push(await priceLine(ctx, line, negotiated?.[`${line.product_id}:${configurationKey(line.configuration)}`]));
  requireValue(new Set(items.map(line => line.supplier_id)).size === 1, 422, "SPLIT_SUPPLIERS", "Use one supplier per quotation.");
  const terms = (await ctx.db.query("SELECT * FROM market.supplier_terms WHERE supplier_id=$1", [items[0].supplier_id])).rows[0];
  const deliveryFee = paise(delivery?.fee ?? terms?.delivery_fee ?? "0");
  const deliveryTaxBps = delivery?.tax_bps ?? terms?.delivery_tax_bps ?? 0;
  const deliveryTax = roundDivide(deliveryFee * BigInt(deliveryTaxBps), 10000n);
  const sum = (field: "subtotal" | "tax" | "total" | "commission") => items.reduce((total, line) => total + paise(line[field]), 0n);
  const total = sum("total") + deliveryFee + deliveryTax;
  const parties = await one(ctx.db, "SELECT market_private.commercial_parties($1,$2) AS parties", [buyerId, items[0].supplier_id]);
  requireValue(total <= 99999999999999n, 422, "TOTAL_TOO_LARGE", "Split the order into smaller checkouts.");
  return { items, currency: "INR", subtotal: moneyString(sum("subtotal")), tax: moneyString(sum("tax") + deliveryTax),
    total: moneyString(total), commission: moneyString(sum("commission")), supplier_payable: moneyString(total - sum("commission")),
    delivery_fee: moneyString(deliveryFee), delivery_tax: moneyString(deliveryTax), delivery_tax_bps: deliveryTaxBps, ...parties.parties };
}

export const offerLineInput = lineInput.extend({ unit_price: decimal }).strict();
