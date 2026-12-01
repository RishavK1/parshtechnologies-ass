import { z } from "zod";
import type { Context } from "../http/router.ts";
import { catalogueRoutes } from "../catalogue/routes.ts";
import { productInput, productPatch, tierInput } from "../catalogue/schemas.ts";
import { validateProduct, productFields, effectiveRules } from "../catalogue/products.ts";
import { buyerAccess, hash, hideFinancials } from "../commerce/shared.ts";
import { supplierCompany } from "../auth.ts";
import { lineInput, priceLine, stockAvailability } from "../commerce/prices.ts";
import { configurationKey } from "../catalogue/configuration.ts";
import { parse, requireValue, safeError } from "../shared/errors.ts";
import { one } from "../shared/queries.ts";
import { id, positiveDecimal } from "../shared/validation.ts";
import { units } from "../shared/money.ts";
import { readCsv } from "./csv.ts";

export const importType = z.enum(["buyer_order", "catalogue", "price_tiers"]);
export type ImportType = z.infer<typeof importType>;
export const headers: Record<ImportType, { allowed: string[]; required: string[] }> = {
  buyer_order: { allowed: ["product_id", "sku", "supplier_id", "quantity", "configuration"], required: ["quantity", "configuration"] },
  catalogue: { allowed: ["sku", "product"], required: ["sku", "product"] },
  price_tiers: { allowed: ["sku", "min_quantity", "unit_price"], required: ["sku", "min_quantity", "unit_price"] },
};
type RowResult = { row: number; line: number; data: Record<string, string>; preview?: unknown; valid: boolean; errors: { field: string; code: string; message: string }[] };
type Operation = { kind: "buyer_order" | "catalogue" | "price_tiers"; product_id?: string; body: unknown };

export async function importAccess(ctx: Context, job: Record<string, any>, mutate = false) {
  if (job.type === "buyer_order") await buyerAccess(ctx, job.company_id);
  else await supplierCompany(ctx.db, ctx.actor, job.company_id);
  requireValue(!mutate || job.created_by === ctx.actor?.id, 403, "IMPORT_OWNER", "Only the uploader may change or apply this import.");
}
function json(value: string) {
  try { return JSON.parse(value); } catch { requireValue(false, 422, "JSON_CELL", "A JSON column contains invalid JSON."); }
}

export async function validateImport(ctx: Context, job: Record<string, any>) {
  const format = headers[job.type as ImportType];
  const rows = readCsv(job.csv_text, format.allowed, format.required);
  const results: RowResult[] = [];
  const operations: Operation[] = [];
  const seen = new Set<string>();
  const schedules = new Map<string, { product_id: string; rows: number[]; tiers: { min_quantity: string; unit_price: string }[] }>();
  const observations: unknown[] = [];
  for (const row of rows) {
    const result: RowResult = { ...row, valid: true, errors: [] };
    try {
      if (job.type === "buyer_order") {
        let productId = row.data.product_id;
        if (productId) parse(id, productId);
        else {
          requireValue(row.data.sku, 422, "SKU_REQUIRED", "Supply product_id or sku.");
          const suppliers = row.data.supplier_id ? parse(id, row.data.supplier_id) : null;
          const products = await ctx.db.query(`SELECT id FROM market.products WHERE sku=$1 AND state='published'
            AND market_private.public_product(id) AND ($2::uuid IS NULL OR supplier_id=$2)`, [row.data.sku, suppliers]);
          requireValue(products.rows.length === 1, 422, products.rows.length ? "AMBIGUOUS_SKU" : "SKU_NOT_FOUND", "Choose one published supplier product.");
          productId = products.rows[0].id;
        }
        const line = parse(lineInput, { product_id: productId, quantity: row.data.quantity, configuration: json(row.data.configuration) });
        const key = `${line.product_id}:${configurationKey(line.configuration)}`;
        requireValue(!seen.has(key), 422, "DUPLICATE_ROW", "Combine duplicate product/configuration lines.");
        seen.add(key);
        const price = await priceLine(ctx, line);
        const stock = await stockAvailability(ctx, price);
        requireValue(stock.in_stock, 422, "INSUFFICIENT_STOCK", "The requested quantity is unavailable.");
        observations.push({ price, stock });
        result.preview = { ...hideFinancials(price), ...stock };
        operations.push({ kind: "buyer_order", body: line });
      } else {
        requireValue(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(row.data.sku), 422, "INVALID_SKU", "Use a valid supplier SKU.");
        const existing = (await ctx.db.query("SELECT * FROM market.products WHERE supplier_id=$1 AND sku=$2", [job.company_id, row.data.sku])).rows[0];
        if (job.type === "catalogue") {
          requireValue(!seen.has(row.data.sku), 422, "DUPLICATE_SKU", "A catalogue import may contain one row per SKU.");
          seen.add(row.data.sku);
          const supplied = json(row.data.product);
          requireValue(supplied && typeof supplied === "object" && !Array.isArray(supplied), 422, "PRODUCT_JSON", "Product must be a JSON object.");
          requireValue(!Object.hasOwn(supplied, "supplier_id") && !Object.hasOwn(supplied, "sku"), 422, "OWNERSHIP_FIELD", "Supplier and SKU come from the upload context/CSV, not the product JSON.");
          const body = existing ? parse(productPatch, supplied) : parse(productInput, { ...supplied, sku: row.data.sku, supplier_id: job.company_id });
          const checked = await validateProduct(ctx.db, existing ? { ...productFields(existing), ...body } : body);
          observations.push({ existing: existing ?? null, checked });
          result.preview = { sku: row.data.sku, action: existing ? "update_draft" : "create_draft", product: checked };
          // Run the same mutation handler in a rolled-back savepoint to validate
          // stock/schema rules exactly as the manual API, without changing data.
          await ctx.db.query("SAVEPOINT catalogue_preview");
          try { await applyCatalogue(ctx, existing?.id, body); }
          finally { await ctx.db.query("ROLLBACK TO SAVEPOINT catalogue_preview"); await ctx.db.query("RELEASE SAVEPOINT catalogue_preview"); }
          operations.push({ kind: "catalogue", product_id: existing?.id, body });
        } else {
          requireValue(existing, 422, "SKU_NOT_FOUND", "SKU does not belong to this supplier.");
          const key = `${existing.id}:${units(parse(positiveDecimal, row.data.min_quantity))}`;
          requireValue(!seen.has(key), 422, "DUPLICATE_TIER", "Quantity thresholds must be unique.");
          seen.add(key);
          const tier = parse(tierInput, { tiers: [{ min_quantity: row.data.min_quantity, unit_price: row.data.unit_price }] }).tiers[0];
          const group = schedules.get(existing.id) ?? { product_id: existing.id, rows: [] as number[], tiers: [] as { min_quantity: string; unit_price: string }[] };
          group.tiers.push(tier); group.rows.push(row.row); schedules.set(existing.id, group);
          result.preview = { sku: row.data.sku, ...tier };
          observations.push({ existing });
        }
      }
    } catch (error) {
      const safe = safeError(error);
      if (safe.status >= 500) throw error;
      result.valid = false;
      const fields = Array.isArray(safe.details) ? safe.details as { field: string; message: string }[] : [];
      if (fields.length) result.errors.push(...fields.map(field => ({
        field: field.field || "row", code: safe.code, message: field.message,
      })));
      else result.errors.push({ field: job.type === "catalogue" ? "product" : job.type === "price_tiers" ? "sku/min_quantity/unit_price" : "product/quantity/configuration", code: safe.code, message: safe.message });
    }
    results.push(result);
  }
  for (const schedule of schedules.values()) {
    try {
      const sorted = schedule.tiers.sort((a, b) => units(a.min_quantity) < units(b.min_quantity) ? -1 : 1);
      for (let index = 1; index < sorted.length; index++) requireValue(units(sorted[index].unit_price) <= units(sorted[index - 1].unit_price), 422, "INVALID_DISCOUNT", "Higher quantity prices cannot increase.");
      const product = await one(ctx.db, "SELECT * FROM market.products WHERE id=$1", [schedule.product_id]);
      const rules = await effectiveRules(ctx.db, product);
      requireValue(units(sorted[0].min_quantity) <= units(rules.moq), 422, "MISSING_PRICE", "Schedule must cover MOQ.");
      observations.push({ rules, previous: (await ctx.db.query("SELECT * FROM market.price_tiers WHERE product_id=$1 ORDER BY min_quantity", [product.id])).rows });
      operations.push({ kind: "price_tiers", product_id: product.id, body: { tiers: sorted } });
    } catch (error) {
      const safe = safeError(error); if (safe.status >= 500) throw error;
      for (const row of results.filter(row => schedule.rows.includes(row.row))) {
        row.valid = false; row.errors.push({ field: "price_tiers", code: safe.code, message: safe.message });
      }
    }
  }
  return { rows: results, operations, hash: hash({ results, operations, observations }), valid: results.every(row => row.valid) };
}

export async function applyCatalogue(ctx: Context, productId: string | undefined, body: unknown) {
  const method = productId ? "PATCH" : "POST";
  const path = productId ? "/supplier/products/:productId" : "/supplier/products";
  const operation = catalogueRoutes.find(route => route.method === method && route.path === path)!;
  // This is an internal call to the existing validated mutation, not an HTTP
  // impersonation. It uses the same actor, transaction and authorisation checks.
  return operation.handler({ ...ctx, params: productId ? { productId } : {}, body: async schema => parse(schema, body) });
}
export async function applyTiers(ctx: Context, productId: string, body: unknown) {
  const operation = catalogueRoutes.find(route => route.method === "PUT" && route.path === "/supplier/products/:productId/tiers")!;
  return operation.handler({ ...ctx, params: { productId }, body: async schema => parse(schema, body) });
}
