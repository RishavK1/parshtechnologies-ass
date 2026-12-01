import { z } from "zod";
import type { Context } from "../http/router.ts";
import { hideFinancials, now } from "../commerce/shared.ts";
import { one } from "../shared/queries.ts";
import { requireValue } from "../shared/errors.ts";

export const documentType = z.enum(["purchase_order", "proforma", "invoice", "receipt", "packing_list"]);
export type DocumentType = z.infer<typeof documentType>;

export async function requestDocument(ctx: Context, checkoutId: string, type: DocumentType, revisionReason?: string) {
  await ctx.db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,41))", [`document:${checkoutId}:${type}`]);
  const checkout = await one(ctx.db, "SELECT * FROM market.checkouts WHERE id=$1", [checkoutId]);
  const order = (await ctx.db.query("SELECT * FROM market.orders WHERE checkout_id=$1", [checkoutId])).rows[0];
  if (type === "proforma") requireValue(checkout.state === "confirmed" || (checkout.state === "pending" && new Date(checkout.expires_at).getTime() > now(ctx).getTime()), 409, "DOCUMENT_GATE", "A live accepted checkout is required.");
  else {
    requireValue(order && checkout.state === "confirmed", 409, "DOCUMENT_GATE", "Confirmed funding and an order are required.");
    requireValue(order.state !== "cancelled", 409, "DOCUMENT_GATE", "New documents cannot be issued for a cancelled order.");
  }
  if (type === "receipt") requireValue(["gateway", "bank_transfer"].includes(order.funding), 409, "RECEIPT_GATE", "A receipt requires confirmed money, not credit or a zero-total order.");
  if (type === "packing_list") requireValue(["packed", "shipped", "delivered", "settled"].includes(order.state), 409, "PACKING_GATE", "Pack the order first.");
  const previous = (await ctx.db.query("SELECT * FROM market.documents WHERE checkout_id=$1 AND type=$2 ORDER BY version DESC LIMIT 1", [checkoutId, type])).rows[0];
  if (previous && !revisionReason) return previous;
  requireValue(!revisionReason || !previous || previous.state === "generated", 409, "REVISION_STATE", "Generate the current version before requesting a correction.");
  const snapshot = order?.snapshot ?? checkout.snapshot;
  requireValue(snapshot.buyer_business && snapshot.supplier_business, 409, "LEGACY_SNAPSHOT", "This historical fixture lacks business identity; do not invent missing invoice fields.");
  const categories = [...new Set(snapshot.items.map((item: { category_id: string }) => item.category_id))];
  let category = "MULTI";
  if (categories.length === 1) {
    const row = await one(ctx.db, "SELECT slug FROM market.categories WHERE id=$1", [categories[0]]);
    category = row.slug.toUpperCase().replace(/[^A-Z0-9-]/g, "");
  }
  const date = now(ctx);
  const reference = order?.id ?? checkout.order_reference;
  const version = previous ? previous.version + 1 : 1;
  const series = previous?.series_number ?? (await one(ctx.db, "SELECT nextval('market.document_numbers')::text AS number")).number;
  const filename = `${reference}_${category}_${date.toISOString().slice(0, 10)}_${type}.pdf`;
  const input = {
    snapshot: hideFinancials(snapshot), address: checkout.address_snapshot,
    reference, checkout_id: checkout.id, order_id: order?.id ?? null, funding: order?.funding ?? "pending",
    issued_at: date.toISOString(), type, version, number: `PT-DEMO-${String(series).padStart(8, "0")}`,
    revision_reason: revisionReason ?? null,
  };
  const document = await one(ctx.db, `INSERT INTO market.documents(checkout_id,order_id,type,series_number,version,revision_reason,input_snapshot,filename)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
  [checkoutId, order?.id ?? null, type, series, version, revisionReason ?? null, JSON.stringify(input), filename]);
  await ctx.db.query(`INSERT INTO market.background_jobs(dedupe_key,kind,entity_id,run_at)
    VALUES($1,'document',$2,$3)`, [`document:${document.id}`, document.id, date]);
  return document;
}

export type DocumentInput = {
  snapshot: {
    buyer_business: { name: string; tax_id: string | null };
    supplier_business: { name: string; tax_id: string | null };
    items: { sku: string; name: string; configuration: Record<string,string>; quantity: string; unit: string;
      unit_price: string; tax_inclusive: boolean; subtotal: string; tax_bps: number; tax: string; total: string }[];
    subtotal: string; delivery_fee: string; delivery_tax: string; delivery_tax_bps?: number; tax: string; total: string;
  };
  type: string; number: string; version: number; reference: string; issued_at: string; funding: string; revision_reason?: string;
  address: { line1: string; city: string; region: string; postal_code: string; country: string };
};
export function documentLines(input: DocumentInput): string[] {
  const snapshot = input.snapshot;
  const lines = [
    `PT MARKET — ${String(input.type).replaceAll("_", " ").toUpperCase()}`,
    "DEMO DOCUMENT — not a guarantee of legal/tax compliance. No live money transfer implied.",
    `Number: ${input.number} | Version: ${input.version}`,
    `Reference: ${input.reference}`, `Issued: ${input.issued_at}`,
    `Buyer: ${snapshot.buyer_business.name} | Tax ID: ${snapshot.buyer_business.tax_id ?? "Not provided"}`,
    `Supplier: ${snapshot.supplier_business.name} | Tax ID: ${snapshot.supplier_business.tax_id ?? "Not provided"}`,
    `Delivery: ${input.address.line1}, ${input.address.city}, ${input.address.region}, ${input.address.postal_code}, ${input.address.country}`,
    `Funding: ${input.funding}`, "",
  ];
  for (const item of snapshot.items) {
    lines.push(`${item.sku} — ${item.name}`, `Configuration: ${JSON.stringify(item.configuration)}`,
      `Quantity: ${item.quantity} ${item.unit}`);
    if (input.type !== "packing_list") lines.push(`Unit price: INR ${item.unit_price} (${item.tax_inclusive ? "tax inclusive" : "tax exclusive"})`,
      `Subtotal: INR ${item.subtotal} | Tax (${item.tax_bps / 100}%): INR ${item.tax} | Total: INR ${item.total}`);
    lines.push("");
  }
  if (input.type !== "packing_list") lines.push(`Merchandise subtotal: INR ${snapshot.subtotal}`,
    `Delivery: INR ${snapshot.delivery_fee} | Delivery tax${snapshot.delivery_tax_bps === undefined ? "" : ` (${snapshot.delivery_tax_bps / 100}%)`}: INR ${snapshot.delivery_tax}`,
    `Tax total: INR ${snapshot.tax}`, `TOTAL: INR ${snapshot.total}`);
  if (input.revision_reason) lines.push(`Correction: ${input.revision_reason}`);
  return lines;
}
