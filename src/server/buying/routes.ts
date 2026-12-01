import { z } from "zod";
import type { Context, Route } from "../http/router.ts";
import { route } from "../http/router.ts";
import { signedIn } from "../auth.ts";
import { buyerAccess, companyId, hideFinancials } from "../commerce/shared.ts";
import { lineInput, linesInput, priceLine, stockAvailability } from "../commerce/prices.ts";
import { configurationKey } from "../catalogue/configuration.ts";
import { parse, requireValue, safeError } from "../shared/errors.ts";
import { id, name, attributes, positiveDecimal } from "../shared/validation.ts";
import { one, paginate, param } from "../shared/queries.ts";

export async function cart(ctx: Context, buyerId: string) {
  const actor = signedIn(ctx.actor);
  await buyerAccess(ctx, buyerId);
  return one(ctx.db, `INSERT INTO market.carts(buyer_id,user_id) VALUES($1,$2)
    ON CONFLICT(buyer_id,user_id) DO UPDATE SET buyer_id=EXCLUDED.buyer_id RETURNING *`, [buyerId, actor.id]);
}
export async function addCartLine(ctx: Context, cartId: string, line: z.infer<typeof lineInput>) {
  await priceLine(ctx, line);
  return one(ctx.db, `INSERT INTO market.cart_items(cart_id,product_id,configuration,configuration_key,quantity)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(cart_id,product_id,configuration_key) DO UPDATE SET quantity=EXCLUDED.quantity RETURNING *`,
  [cartId, line.product_id, JSON.stringify(line.configuration), configurationKey(line.configuration), line.quantity]);
}
async function ownedList(ctx: Context, listId: string) {
  signedIn(ctx.actor);
  const list = await one(ctx.db, "SELECT * FROM market.saved_lists WHERE id=$1", [listId]);
  await buyerAccess(ctx, list.buyer_id);
  return list;
}

export const buyingRoutes: Route[] = [
  route("GET", "/saved-lists", "buyer-member", "Company saved lists", async ctx => {
    const filters = parse(z.object({ company_id: id.optional(), buyer_id: id.optional() })
      .refine(value => Boolean(value.company_id || value.buyer_id), "Select a buyer company.")
      .refine(value => !value.company_id || !value.buyer_id || value.company_id === value.buyer_id,
        "Buyer and company scopes must match."), ctx.query);
    const buyerId = (filters.company_id ?? filters.buyer_id)!; await buyerAccess(ctx, buyerId);
    return paginate(ctx.db, "SELECT * FROM market.saved_lists WHERE buyer_id=$1 ORDER BY created_at,id", [buyerId], ctx.query);
  }),
  route("POST", "/saved-lists", "buyer-member", "Create product/supplier shortlist", async ctx => {
    const body = await ctx.body(z.object({ buyer_id: id, name }).strict());
    await buyerAccess(ctx, body.buyer_id);
    return one(ctx.db, "INSERT INTO market.saved_lists(buyer_id,name) VALUES($1,$2) RETURNING *", [body.buyer_id, body.name]);
  }),
  route("GET", "/saved-lists/:listId", "buyer-member", "Read shortlist and saved items", async ctx => {
    const list = await ownedList(ctx, param(ctx, "listId"));
    return { ...list, items: (await ctx.db.query("SELECT * FROM market.saved_items WHERE list_id=$1 ORDER BY id", [list.id])).rows };
  }),
  route("PATCH", "/saved-lists/:listId", "buyer-member", "Rename shortlist", async ctx => {
    const list = await ownedList(ctx, param(ctx, "listId"));
    const body = await ctx.body(z.object({ name }).strict());
    return one(ctx.db, "UPDATE market.saved_lists SET name=$2 WHERE id=$1 RETURNING *", [list.id, body.name]);
  }),
  route("DELETE", "/saved-lists/:listId", "buyer-member", "Remove shortlist", async ctx => {
    const list = await ownedList(ctx, param(ctx, "listId"));
    await ctx.db.query("DELETE FROM market.saved_lists WHERE id=$1", [list.id]);
    return { removed: true };
  }),
  route("POST", "/saved-lists/:listId/items", "buyer-member", "Save a published product or verified supplier", async ctx => {
    const list = await ownedList(ctx, param(ctx, "listId"));
    const body = await ctx.body(z.object({ product_id: id.optional(), supplier_id: id.optional() }).strict()
      .refine(value => Boolean(value.product_id) !== Boolean(value.supplier_id), "Choose exactly one product or supplier."));
    if (body.product_id) await one(ctx.db, "SELECT id FROM market.products WHERE id=$1 AND state='published' AND market_private.public_product(id)", [body.product_id]);
    if (body.supplier_id) await one(ctx.db, "SELECT company_id FROM market.supplier_profiles WHERE company_id=$1 AND market_private.supplier_live(company_id)", [body.supplier_id]);
    return one(ctx.db, "INSERT INTO market.saved_items(list_id,product_id,supplier_id) VALUES($1,$2,$3) RETURNING *", [list.id, body.product_id ?? null, body.supplier_id ?? null]);
  }),
  route("DELETE", "/saved-lists/:listId/items/:itemId", "buyer-member", "Remove saved item", async ctx => {
    const list = await ownedList(ctx, param(ctx, "listId"));
    await one(ctx.db, "DELETE FROM market.saved_items WHERE list_id=$1 AND id=$2 RETURNING id", [list.id, param(ctx, "itemId")]);
    return { removed: true };
  }),
  route("GET", "/cart", "buyer-member", "Current user's company cart", async ctx => {
    const own = await cart(ctx, companyId(ctx));
    return { ...own, items: (await ctx.db.query("SELECT * FROM market.cart_items WHERE cart_id=$1 ORDER BY id", [own.id])).rows };
  }),
  route("POST", "/cart/items", "buyer-member", "Add or replace configured cart quantity", async ctx => {
    const body = await ctx.body(lineInput.extend({ buyer_id: id }).strict());
    const own = await cart(ctx, body.buyer_id);
    return addCartLine(ctx, own.id, parse(lineInput, { product_id: body.product_id, quantity: body.quantity, configuration: body.configuration }));
  }),
  route("PATCH", "/cart/items/:itemId", "buyer-member", "Update cart quantity/configuration", async ctx => {
    signedIn(ctx.actor);
    const item = await one(ctx.db, "SELECT * FROM market.cart_items WHERE id=$1 FOR UPDATE", [param(ctx, "itemId")]);
    const own = await one(ctx.db, "SELECT buyer_id FROM market.carts WHERE id=$1", [item.cart_id]);
    await buyerAccess(ctx, own.buyer_id);
    const body = await ctx.body(z.object({ quantity: positiveDecimal, configuration: attributes.optional() }).strict());
    const line = { product_id: item.product_id, quantity: body.quantity, configuration: body.configuration ?? item.configuration };
    await priceLine(ctx, line);
    return one(ctx.db, "UPDATE market.cart_items SET quantity=$2,configuration=$3,configuration_key=$4 WHERE id=$1 RETURNING *",
      [item.id, line.quantity, JSON.stringify(line.configuration), configurationKey(line.configuration)]);
  }),
  route("DELETE", "/cart/items/:itemId", "buyer-member", "Remove own cart item", async ctx => {
    signedIn(ctx.actor);
    await one(ctx.db, "DELETE FROM market.cart_items WHERE id=$1 RETURNING id", [param(ctx, "itemId")]);
    return { removed: true };
  }),
  route("POST", "/cart/validate", "buyer-member", "Revalidate current cart without accepting prices", async ctx => {
    const body = await ctx.body(z.object({ buyer_id: id }).strict());
    const own = await cart(ctx, body.buyer_id);
    const items = (await ctx.db.query("SELECT * FROM market.cart_items WHERE cart_id=$1 ORDER BY id", [own.id])).rows;
    const results = [];
    for (const item of items) {
      try {
        const price = await priceLine(ctx, item);
        const stock = await stockAvailability(ctx, price);
        results.push({ item_id: item.id, price: hideFinancials(price), ...stock, valid: stock.in_stock });
      } catch (error) {
        const safe = safeError(error);
        if (safe.status >= 500) throw error;
        results.push({ item_id: item.id, valid: false, error: { code: safe.code, message: safe.message } });
      }
    }
    return { items: results, valid: results.length > 0 && results.every(item => item.valid) };
  }),
  route("POST", "/cart/quick-order/preview", "buyer-member", "Parse pasted SKU quantities with row errors", async ctx => {
    const body = await ctx.body(z.object({ buyer_id: id, text: z.string().min(1).max(50000), supplier_id: id.optional(), configuration: attributes.default({}) }).strict());
    await buyerAccess(ctx, body.buyer_id);
    const rows = body.text.split(/\r?\n/);
    requireValue(rows.length <= 200, 422, "ROW_LIMIT", "Paste at most 200 lines.");
    const results = [];
    for (let index = 0; index < rows.length; index++) {
      if (!rows[index].trim()) continue;
      const [sku, quantity, extra] = rows[index].trim().split(/[,\t ]+/);
      try {
        requireValue(sku && quantity && !extra, 422, "ROW_FORMAT", "Use SKU and quantity on each line.");
        parse(positiveDecimal, quantity);
        const products = await ctx.db.query(`SELECT id FROM market.products WHERE sku=$1 AND state='published'
          AND market_private.public_product(id) AND ($2::uuid IS NULL OR supplier_id=$2)`, [sku, body.supplier_id ?? null]);
        requireValue(products.rows.length === 1, 422, products.rows.length ? "AMBIGUOUS_SKU" : "SKU_NOT_FOUND",
          products.rows.length ? "Choose a supplier for this SKU." : "Published SKU not found.");
        const line = { product_id: products.rows[0].id, quantity, configuration: body.configuration };
        const price = await priceLine(ctx, line);
        const stock = await stockAvailability(ctx, price);
        results.push({ row: index + 1, valid: stock.in_stock, line, price: hideFinancials(price), ...stock });
      } catch (error) {
        const safe = safeError(error);
        if (safe.status >= 500) throw error;
        results.push({ row: index + 1, valid: false, field: "sku/quantity/configuration", error: { code: safe.code, message: safe.message } });
      }
    }
    return { rows: results, valid: results.length > 0 && results.every(row => row.valid) };
  }),
  route("POST", "/cart/quick-order/apply", "buyer-member", "Explicitly add selected valid lines after revalidation", async ctx => {
    const body = await ctx.body(z.object({ buyer_id: id, items: linesInput }).strict());
    const own = await cart(ctx, body.buyer_id);
    const items = [];
    for (const line of body.items) items.push(await addCartLine(ctx, own.id, line));
    return { cart_id: own.id, items };
  }),
];
