import { z } from "zod";
import { adminOnly, companyAccess } from "../auth.ts";
import { route } from "../http/router.ts";
import type { Route } from "../http/router.ts";
import { validateConfiguration, configurationKey } from "../catalogue/configuration.ts";
import { effectiveRules } from "../catalogue/products.ts";
import { definitionSchema } from "../catalogue/schemas.ts";
import { audit } from "../shared/audit.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { one, paginate, param } from "../shared/queries.ts";
import { attributes, basisPoints, dateTime, id, positiveDecimal } from "../shared/validation.ts";
import { units } from "../shared/money.ts";
import { calculatePrice } from "./calculate.ts";

const commissionInput = z.object({
  category_id: id.nullable().default(null),
  supplier_id: id.nullable().default(null),
  rate_bps: basisPoints,
  starts_at: dateTime,
  ends_at: dateTime.nullable().default(null),
}).strict().refine(value => !(value.category_id && value.supplier_id), "Choose category OR supplier scope.")
  .refine(value => !value.ends_at || Date.parse(value.ends_at) > Date.parse(value.starts_at), "End must follow start.");

export const pricingRoutes: Route[] = [
  route("POST", "/pricing/preview", "public/buyer; supplier-own", "Live tier/MOQ/pack/tax calculation", async ctx => {
    const body = await ctx.body(z.object({
      product_id: id, quantity: positiveDecimal, configuration: attributes,
      buyer_company_id: id.optional(),
    }).strict());
    let taxDisplay = "exclusive";
    if (body.buyer_company_id) {
      const company = await companyAccess(ctx.db, ctx.actor, body.buyer_company_id);
      requireValue(company.kind === "buyer", 422, "BUYER_REQUIRED", "Select a buyer company.");
      taxDisplay = company.tax_display;
    }
    const product = await one(ctx.db, `SELECT p.* FROM market.products p JOIN market.categories c ON c.id=p.category_id
      WHERE p.id=$1 AND p.state='published' AND c.active AND market_private.supplier_live(p.supplier_id)`, [body.product_id]);
    const schema = await one(ctx.db, "SELECT definitions FROM market.attribute_schemas WHERE id=$1", [product.schema_id]);
    validateConfiguration(parse(definitionSchema, schema.definitions), product.allowed_options, product.excluded_combinations, body.configuration);
    const rules = await effectiveRules(ctx.db, product);
    const tiers = (await ctx.db.query("SELECT min_quantity,unit_price FROM market.price_tiers WHERE product_id=$1 ORDER BY min_quantity", [product.id])).rows;
    const commission = await one(ctx.db, "SELECT market_private.commission_rate($1,$2) AS rate", [product.supplier_id, product.category_id]);
    requireValue(commission.rate !== null, 503, "COMMISSION_NOT_CONFIGURED", "The platform commission schedule is not configured.");
    const result = calculatePrice({
      quantity: body.quantity, moq: rules.moq, packSize: rules.pack_size, tiers,
      adjustments: Object.entries(body.configuration).map(([key, value]) => {
        const adjustments = Object.hasOwn(product.option_adjustments, key) ? product.option_adjustments[key] : {};
        return Object.hasOwn(adjustments, value) ? adjustments[value] : "0";
      }),
      taxBps: product.tax_bps, taxInclusive: product.tax_inclusive, commissionBps: commission.rate,
    });
    let available: string | null = null;
    if (product.inventory_mode !== "none") {
      const key = product.inventory_mode === "product" ? "base" : configurationKey(body.configuration);
      const stock = await one(ctx.db, "SELECT market_private.available_stock($1,$2)::text AS available", [product.id, key]);
      available = stock.available ?? "0";
    }
    const { commission: privateCommission, supplier_merchandise_payable: privatePayable, ...publicPrice } = result;
    const commercial = ctx.actor?.isAdmin || (ctx.actor && (await ctx.db.query(
      "SELECT 1 FROM market.memberships WHERE company_id=$1 AND user_id=$2", [product.supplier_id, ctx.actor.id])).rows.length > 0);
    return {
      ...publicPrice, currency: product.currency, tax_bps: product.tax_bps, tax_inclusive: product.tax_inclusive,
      tax_display: taxDisplay, display_unit_price: taxDisplay === "inclusive" ? result.unit_price_inclusive : result.unit_price_exclusive,
      moq: rules.moq, pack_size: rules.pack_size, lead_time_days: rules.lead_time_days,
      available_quantity: available, in_stock: available === null || units(available) >= units(body.quantity),
      ...(commercial ? { commission: privateCommission, supplier_merchandise_payable: privatePayable } : {}),
      indicative: true,
    };
  }),
  route("GET", "/admin/commission-rules", "admin", "Effective-dated commission schedules", async ctx => {
    adminOnly(ctx.actor);
    return paginate(ctx.db, "SELECT * FROM market.commission_rules ORDER BY starts_at DESC,id", [], ctx.query);
  }),
  route("POST", "/admin/commission-rules", "admin", "Create non-overlapping commission rule", async ctx => {
    adminOnly(ctx.actor);
    const body = await ctx.body(commissionInput);
    if (body.supplier_id) await one(ctx.db, "SELECT id FROM market.companies WHERE id=$1 AND kind='supplier'", [body.supplier_id]);
    // Serialise the small admin-only rule set before checking overlapping periods.
    await ctx.db.query("SELECT pg_advisory_xact_lock(52617002)");
    const overlap = await ctx.db.query(`SELECT id FROM market.commission_rules
      WHERE supplier_id IS NOT DISTINCT FROM $1::uuid AND category_id IS NOT DISTINCT FROM $2::uuid
      AND tstzrange(starts_at,ends_at,'[)') && tstzrange($3::timestamptz,$4::timestamptz,'[)')`,
    [body.supplier_id, body.category_id, body.starts_at, body.ends_at]);
    requireValue(overlap.rows.length === 0, 409, "COMMISSION_OVERLAP", "Close the existing rule before adding an overlapping schedule.");
    const result = await one(ctx.db, "INSERT INTO market.commission_rules(category_id,supplier_id,rate_bps,starts_at,ends_at) VALUES($1,$2,$3,$4,$5) RETURNING *",
      [body.category_id, body.supplier_id, body.rate_bps, body.starts_at, body.ends_at]);
    await audit(ctx.db, "commission.created", result.id);
    return result;
  }),
  route("PATCH", "/admin/commission-rules/:ruleId", "admin", "Close a commission rule; create a new rule to change rate", async ctx => {
    adminOnly(ctx.actor);
    const ruleId = param(ctx, "ruleId");
    const body = await ctx.body(z.object({ ends_at: dateTime }).strict());
    await ctx.db.query("SELECT pg_advisory_xact_lock(52617002)");
    const old = await one(ctx.db, "SELECT * FROM market.commission_rules WHERE id=$1 FOR UPDATE", [ruleId]);
    requireValue(Date.parse(body.ends_at) > new Date(old.starts_at).getTime() && Date.parse(body.ends_at) >= Date.now(),
      422, "INVALID_PERIOD", "End must follow start and cannot rewrite a past period.");
    requireValue(old.ends_at === null || Date.parse(body.ends_at) <= new Date(old.ends_at).getTime(), 409, "RULE_EXTENSION", "A closed rule cannot be extended.");
    const result = await one(ctx.db, "UPDATE market.commission_rules SET ends_at=$2 WHERE id=$1 RETURNING *", [ruleId, body.ends_at]);
    await audit(ctx.db, "commission.closed", ruleId);
    return result;
  }),
];
