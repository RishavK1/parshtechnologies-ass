import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { adminOnly, buyerCatalogueCompany, supplierCompany } from "../auth.ts";
import { route } from "../http/router.ts";
import type { Route } from "../http/router.ts";
import { audit } from "../shared/audit.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { decimalString, units } from "../shared/money.ts";
import { one, paginate, param } from "../shared/queries.ts";
import { attributes, id, name } from "../shared/validation.ts";
import { categoryInput, definitionSchema, productInput, productPatch, rulesInput, schemaInput, tierInput } from "./schemas.ts";
import { checkPublishable, effectiveRules, lockCategoryRules, ownedProduct, productFields, validateProduct } from "./products.ts";
import { configurationKey, validateConfiguration } from "./configuration.ts";

const publicProductFields = `p.id,p.supplier_id,p.category_id,p.schema_id,p.sku,p.name,p.description,p.unit,p.currency,
  p.allowed_options,p.excluded_combinations,p.option_adjustments,p.moq,p.pack_size,p.lead_time_days,p.tax_bps,p.tax_inclusive,p.created_at`;

export const catalogueRoutes: Route[] = [
  route("GET", "/categories", "public", "Equal-weight category hub data", async ctx =>
    (await ctx.db.query("SELECT id,name,slug FROM market.categories WHERE active ORDER BY name,id")).rows),
  route("GET", "/categories/:categoryId", "public", "Category schema and rules", async ctx => {
    const categoryId = param(ctx, "categoryId");
    const category = await one(ctx.db, "SELECT id,name,slug FROM market.categories WHERE id=$1 AND active", [categoryId]);
    const schema = await one(ctx.db, "SELECT id,version,definitions FROM market.attribute_schemas WHERE category_id=$1 ORDER BY version DESC LIMIT 1", [categoryId]);
    const rules = await one(ctx.db, "SELECT * FROM market.category_rules WHERE category_id=$1", [categoryId]);
    return { ...category, schema, rules };
  }),
  route("GET", "/admin/categories", "admin", "Paginated category directory including archived categories", async ctx => {
    adminOnly(ctx.actor);
    return paginate(ctx.db, "SELECT id,name,slug,active FROM market.categories ORDER BY name,id", [], ctx.query);
  }),
  route("GET", "/admin/categories/:categoryId", "admin", "Category availability, immutable schema history and rules", async ctx => {
    adminOnly(ctx.actor);
    const categoryId = param(ctx, "categoryId");
    const category = await one(ctx.db, "SELECT id,name,slug,active FROM market.categories WHERE id=$1", [categoryId]);
    const schemas = (await ctx.db.query(`SELECT id,version,definitions FROM market.attribute_schemas
      WHERE category_id=$1 ORDER BY version DESC,id LIMIT 1001`, [categoryId])).rows;
    requireValue(schemas.length <= 1000, 422, "SCHEMA_HISTORY_LIMIT", "Category schema history exceeds the 1,000-version review limit.");
    requireValue(schemas[0], 404, "NOT_FOUND", "Category schema not found.");
    const rules = await one(ctx.db, `SELECT category_id,moq,pack_size,lead_time_days,required_compliance
      FROM market.category_rules WHERE category_id=$1`, [categoryId]);
    return { ...category, schema: schemas[0], schemas, rules };
  }),
  route("POST", "/admin/categories", "admin", "Add category", async ctx => {
    adminOnly(ctx.actor);
    const body = await ctx.body(categoryInput.extend({ definitions: definitionSchema, rules: rulesInput }).strict());
    const category = await one(ctx.db, "INSERT INTO market.categories(name,slug) VALUES($1,$2) RETURNING *", [body.name, body.slug]);
    await ctx.db.query("INSERT INTO market.attribute_schemas(category_id,version,definitions) VALUES($1,1,$2)", [category.id, JSON.stringify(body.definitions)]);
    await ctx.db.query("INSERT INTO market.category_rules VALUES($1,$2,$3,$4,$5)", [category.id, body.rules.moq, body.rules.pack_size, body.rules.lead_time_days, body.rules.required_compliance]);
    await audit(ctx.db, "category.created", category.id);
    return category;
  }),
  route("PATCH", "/admin/categories/:categoryId", "admin", "Edit/archive category", async ctx => {
    adminOnly(ctx.actor);
    const body = await ctx.body(categoryInput.extend({ active: z.boolean() }).partial().refine(value => Object.keys(value).length > 0));
    const categoryId = param(ctx, "categoryId");
    const category = await one(ctx.db, "UPDATE market.categories SET name=COALESCE($2,name),slug=COALESCE($3,slug),active=COALESCE($4,active) WHERE id=$1 RETURNING *",
      [categoryId, body.name ?? null, body.slug ?? null, body.active ?? null]);
    await audit(ctx.db, "category.updated", categoryId);
    return category;
  }),
  route("POST", "/admin/categories/:categoryId/schemas", "admin", "Create immutable attribute-schema version", async ctx => {
    adminOnly(ctx.actor);
    const categoryId = param(ctx, "categoryId");
    const body = await ctx.body(schemaInput);
    await one(ctx.db, "SELECT id FROM market.categories WHERE id=$1 FOR UPDATE", [categoryId]);
    const result = await one(ctx.db, `INSERT INTO market.attribute_schemas(category_id,version,definitions)
      SELECT $1,COALESCE(MAX(version),0)+1,$2 FROM market.attribute_schemas WHERE category_id=$1 RETURNING *`, [categoryId, JSON.stringify(body.definitions)]);
    await audit(ctx.db, "category.schema_created", categoryId, { version: result.version });
    return result;
  }),
  route("PUT", "/admin/categories/:categoryId/rules", "admin", "Replace category rules", async ctx => {
    adminOnly(ctx.actor);
    const categoryId = param(ctx, "categoryId");
    const body = await ctx.body(rulesInput);
    await lockCategoryRules(ctx.db, categoryId);
    await one(ctx.db, "SELECT id FROM market.categories WHERE id=$1 FOR UPDATE", [categoryId]);
    const published = await ctx.db.query(`SELECT p.id,p.moq,
      (SELECT min(min_quantity)::text FROM market.price_tiers WHERE product_id=p.id) AS first_tier,
      ARRAY(SELECT pf.compliance_type FROM market.product_files pf JOIN market.files f ON f.id=pf.file_id
        WHERE pf.product_id=p.id AND f.state='ready') AS compliance
      FROM market.products p WHERE p.category_id=$1 AND p.state='published'`, [categoryId]);
    const affected = published.rows.filter(product =>
      product.first_tier === null || units(product.first_tier) > units(product.moq ?? body.moq) ||
      !body.required_compliance.every(type => product.compliance.includes(type)));
    requireValue(affected.length === 0, 409, "RULES_AFFECT_PUBLISHED_PRODUCTS",
      "Update or archive affected published products before applying these category rules.");
    const result = await one(ctx.db, `INSERT INTO market.category_rules VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(category_id) DO UPDATE SET moq=$2,pack_size=$3,lead_time_days=$4,required_compliance=$5 RETURNING *`,
    [categoryId, body.moq, body.pack_size, body.lead_time_days, body.required_compliance]);
    await audit(ctx.db, "category.rules_changed", categoryId);
    return result;
  }),
  route("GET", "/products", "public/buyer; supplier-own", "Search/filter published products", async ctx => {
    const filters = parse(z.object({
      category_id: id.optional(), supplier_id: id.optional(), buyer_company_id: id.optional(), q: z.string().trim().min(1).max(100).optional(),
      attributes: z.string().max(5000).optional(),
    }), ctx.query);
    if (filters.buyer_company_id) await buyerCatalogueCompany(ctx.db, ctx.actor, filters.buyer_company_id);
    let selection: Record<string, string> = {};
    if (filters.attributes) {
      let raw: unknown;
      try { raw = JSON.parse(filters.attributes); } catch { requireValue(false, 400, "INVALID_FILTER", "Attributes must be JSON."); }
      selection = parse(attributes, raw);
    }
    const args: unknown[] = [filters.category_id ?? null, filters.supplier_id ?? null, filters.q ?? null];
    let sql = `SELECT ${publicProductFields} FROM market.products p JOIN market.categories c ON c.id=p.category_id
      WHERE p.state='published' AND c.active AND market_private.supplier_live(p.supplier_id)
      AND ($1::uuid IS NULL OR p.category_id=$1) AND ($2::uuid IS NULL OR p.supplier_id=$2)
      AND ($3::text IS NULL OR p.search_vector @@ plainto_tsquery('simple',$3))`;
    for (const [key, value] of Object.entries(selection)) {
      args.push(key, JSON.stringify([value]));
      sql += ` AND (p.allowed_options -> $${args.length - 1}::text) @> $${args.length}::jsonb`;
    }
    return paginate(ctx.db, sql + " ORDER BY p.created_at DESC,p.id", args, ctx.query);
  }),
  route("GET", "/products/:productId", "public/buyer; supplier-own", "Published configured product", async ctx => {
    const productId = param(ctx, "productId");
    const buyerId = parse(id.optional(), ctx.query.buyer_company_id);
    if (buyerId) await buyerCatalogueCompany(ctx.db, ctx.actor, buyerId);
    const product = await one(ctx.db, `SELECT ${publicProductFields} FROM market.products p JOIN market.categories c ON c.id=p.category_id
      WHERE p.id=$1 AND p.state='published' AND c.active AND market_private.supplier_live(p.supplier_id)`, [productId]);
    const schema = await one(ctx.db, "SELECT id,version,definitions FROM market.attribute_schemas WHERE id=$1", [product.schema_id]);
    const tiers = (await ctx.db.query("SELECT min_quantity,unit_price FROM market.price_tiers WHERE product_id=$1 ORDER BY min_quantity", [productId])).rows;
    const media = (await ctx.db.query("SELECT file_id,compliance_type FROM market.product_files WHERE product_id=$1 AND public ORDER BY file_id", [productId])).rows;
    return { ...product, schema, rules: await effectiveRules(ctx.db, product), tiers, media };
  }),
  route("GET", "/suppliers", "public", "Verified suppliers by category", async ctx => {
    const categoryId = parse(id.optional(), ctx.query.category_id);
    return paginate(ctx.db, `SELECT company_id,public_name,description,category_ids FROM market.supplier_profiles
      WHERE market_private.supplier_live(company_id) AND ($1::uuid IS NULL OR $1=ANY(category_ids)) ORDER BY public_name,company_id`, [categoryId ?? null], ctx.query);
  }),
  route("GET", "/suppliers/:supplierId", "public", "Verified supplier showcase", async ctx =>
    one(ctx.db, `SELECT company_id,public_name,description,category_ids FROM market.supplier_profiles
      WHERE company_id=$1 AND market_private.supplier_live(company_id)`, [param(ctx, "supplierId")])),
  route("GET", "/supplier/profile", "supplier-owner", "Read own supplier profile", async ctx => {
    const companyId = parse(id, ctx.query.company_id);
    await supplierCompany(ctx.db, ctx.actor, companyId);
    return one(ctx.db, "SELECT * FROM market.supplier_profiles WHERE company_id=$1", [companyId]);
  }),
  route("PATCH", "/supplier/profile", "supplier-owner", "Update supplier profile/category associations", async ctx => {
    const companyId = parse(id, ctx.query.company_id);
    await supplierCompany(ctx.db, ctx.actor, companyId);
    const body = await ctx.body(z.object({
      public_name: name, description: z.string().trim().max(5000), category_ids: z.array(id).max(100).refine(ids => new Set(ids).size === ids.length),
    }).strict());
    const categories = await ctx.db.query("SELECT id FROM market.categories WHERE active AND id=ANY($1::uuid[])", [body.category_ids]);
    requireValue(categories.rows.length === body.category_ids.length, 422, "INVALID_CATEGORIES", "Choose active categories.");
    const result = await one(ctx.db, "UPDATE market.supplier_profiles SET public_name=$2,description=$3,category_ids=$4 WHERE company_id=$1 RETURNING *",
      [companyId, body.public_name, body.description, body.category_ids]);
    await audit(ctx.db, "supplier.profile_updated", companyId);
    return result;
  }),
  route("GET", "/supplier/products", "supplier-owner", "List own product drafts/published/archive", async ctx => {
    const companyId = parse(id, ctx.query.company_id);
    await supplierCompany(ctx.db, ctx.actor, companyId);
    const state = parse(z.enum(["draft", "published", "archived"]).optional(), ctx.query.state);
    return paginate(ctx.db, "SELECT * FROM market.products WHERE supplier_id=$1 AND ($2::text IS NULL OR state=$2) ORDER BY created_at DESC,id", [companyId, state ?? null], ctx.query);
  }),
  route("POST", "/supplier/products", "supplier-owner", "Create parameter-driven product draft", async ctx => {
    const input = await ctx.body(productInput);
    await supplierCompany(ctx.db, ctx.actor, input.supplier_id);
    const body = await validateProduct(ctx.db, input);
    const result = await one(ctx.db, `INSERT INTO market.products
      (supplier_id,category_id,schema_id,sku,name,description,unit,currency,allowed_options,excluded_combinations,
       option_adjustments,moq,pack_size,lead_time_days,tax_bps,tax_inclusive,inventory_mode)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
    [body.supplier_id, body.category_id, body.schema_id, body.sku, body.name, body.description, body.unit, body.currency,
      JSON.stringify(body.allowed_options), JSON.stringify(body.excluded_combinations), JSON.stringify(body.option_adjustments),
      body.moq, body.pack_size, body.lead_time_days, body.tax_bps, body.tax_inclusive, body.inventory_mode]);
    await audit(ctx.db, "product.created", result.id);
    return result;
  }),
  route("GET", "/supplier/products/:productId", "supplier-owner", "Read own complete product", async ctx => ownedProduct(ctx.db, ctx.actor, param(ctx, "productId"))),
  route("PATCH", "/supplier/products/:productId", "supplier-owner", "Edit draft configuration; return published products to draft", async ctx => {
    const productId = param(ctx, "productId");
    const old = await ownedProduct(ctx.db, ctx.actor, productId, true);
    const patch = await ctx.body(productPatch);
    const body = await validateProduct(ctx.db, { ...productFields(old), ...patch });
    if (old.inventory_mode !== body.inventory_mode || old.unit !== body.unit ||
        !isDeepStrictEqual(old.allowed_options, body.allowed_options) ||
        !isDeepStrictEqual(old.excluded_combinations, body.excluded_combinations)) {
      const stock = await ctx.db.query("SELECT 1 FROM market.inventory_balances WHERE product_id=$1 AND (quantity>0 OR reserved>0) LIMIT 1", [productId]);
      requireValue(stock.rows.length === 0, 409, "STOCK_CONFIGURATION_CONFLICT", "Clear stock before changing inventory mode, units or configuration rules.");
    }
    const result = await one(ctx.db, `UPDATE market.products SET category_id=$2,schema_id=$3,sku=$4,name=$5,description=$6,
      unit=$7,allowed_options=$8,excluded_combinations=$9,option_adjustments=$10,moq=$11,pack_size=$12,
      lead_time_days=$13,tax_bps=$14,tax_inclusive=$15,inventory_mode=$16,state='draft',updated_at=now()
      WHERE id=$1 RETURNING *`, [productId, body.category_id, body.schema_id, body.sku, body.name, body.description,
      body.unit, JSON.stringify(body.allowed_options), JSON.stringify(body.excluded_combinations), JSON.stringify(body.option_adjustments),
      body.moq, body.pack_size, body.lead_time_days, body.tax_bps, body.tax_inclusive, body.inventory_mode]);
    await audit(ctx.db, "product.updated", productId);
    return result;
  }),
  route("POST", "/supplier/products/:productId/publish", "approved-supplier-owner", "Validate and publish product", async ctx => {
    const productId = param(ctx, "productId");
    const product = await ownedProduct(ctx.db, ctx.actor, productId, true);
    await supplierCompany(ctx.db, ctx.actor, product.supplier_id, true);
    await lockCategoryRules(ctx.db, product.category_id);
    await checkPublishable(ctx.db, { ...productFields(product), id: productId });
    const result = await one(ctx.db, "UPDATE market.products SET state='published',updated_at=now() WHERE id=$1 RETURNING id,state", [productId]);
    await audit(ctx.db, "product.published", productId);
    return result;
  }),
  route("POST", "/supplier/products/:productId/archive", "supplier-owner", "Archive product retaining history", async ctx => {
    const productId = param(ctx, "productId");
    await ownedProduct(ctx.db, ctx.actor, productId, true);
    const result = await one(ctx.db, "UPDATE market.products SET state='archived',updated_at=now() WHERE id=$1 RETURNING id,state", [productId]);
    await audit(ctx.db, "product.archived", productId);
    return result;
  }),
  route("GET", "/supplier/products/:productId/tiers", "supplier-owner", "Read own tier schedule", async ctx => {
    const productId = param(ctx, "productId");
    await ownedProduct(ctx.db, ctx.actor, productId);
    return (await ctx.db.query("SELECT min_quantity,unit_price FROM market.price_tiers WHERE product_id=$1 ORDER BY min_quantity", [productId])).rows;
  }),
  route("PUT", "/supplier/products/:productId/tiers", "supplier-owner", "Replace validated quantity-discount schedule", async ctx => {
    const productId = param(ctx, "productId");
    const product = await ownedProduct(ctx.db, ctx.actor, productId, true);
    const body = await ctx.body(tierInput);
    await lockCategoryRules(ctx.db, product.category_id);
    const tiers = body.tiers.sort((a, b) => units(a.min_quantity) < units(b.min_quantity) ? -1 : 1);
    for (let i = 1; i < tiers.length; i++) {
      requireValue(units(tiers[i].min_quantity) !== units(tiers[i - 1].min_quantity), 422, "DUPLICATE_TIER", "Quantity breaks must be unique.");
      requireValue(units(tiers[i].unit_price) <= units(tiers[i - 1].unit_price), 422, "INVALID_DISCOUNT", "Unit prices cannot rise at higher quantity breaks.");
    }
    const rules = await effectiveRules(ctx.db, product);
    requireValue(units(tiers[0].min_quantity) <= units(rules.moq), 422, "MISSING_PRICE", "The first tier must cover the MOQ.");
    await ctx.db.query("DELETE FROM market.price_tiers WHERE product_id=$1", [productId]);
    for (const tier of tiers) await ctx.db.query("INSERT INTO market.price_tiers VALUES($1,$2,$3)", [productId, tier.min_quantity, tier.unit_price]);
    await audit(ctx.db, "product.tiers_changed", productId);
    return tiers;
  }),
  route("GET", "/supplier/products/:productId/files", "supplier-owner", "Read own product image/compliance associations", async ctx => {
    const productId = param(ctx, "productId");
    await ownedProduct(ctx.db, ctx.actor, productId);
    return (await ctx.db.query("SELECT * FROM market.product_files WHERE product_id=$1 ORDER BY file_id", [productId])).rows;
  }),
  route("PUT", "/supplier/products/:productId/files", "supplier-owner", "Replace own product image/compliance associations", async ctx => {
    const productId = param(ctx, "productId");
    const product = await ownedProduct(ctx.db, ctx.actor, productId, true);
    const body = await ctx.body(z.object({ files: z.array(z.object({
      file_id: id, compliance_type: z.string().trim().min(1).max(80).nullable(),
      public: z.boolean(),
    }).strict()).max(30).refine(items => new Set(items.map(item => item.file_id)).size === items.length) }).strict());
    for (const entry of body.files) {
      const file = await one(ctx.db, "SELECT * FROM market.files WHERE id=$1 AND company_id=$2 AND state='ready' FOR SHARE", [entry.file_id, product.supplier_id]);
      requireValue(["product_image", "compliance"].includes(file.purpose), 422, "INVALID_FILE_PURPOSE", "Only product images or compliance documents may be attached.");
      requireValue((file.purpose === "compliance") === Boolean(entry.compliance_type), 422, "COMPLIANCE_TYPE", "Compliance files require a compliance type; images must not have one.");
      requireValue(file.purpose !== "product_image" || entry.public, 422, "PRIVATE_IMAGE", "Catalogue product images must be public.");
    }
    await ctx.db.query("DELETE FROM market.product_files WHERE product_id=$1", [productId]);
    for (const entry of body.files) await ctx.db.query("INSERT INTO market.product_files VALUES($1,$2,$3,$4)", [productId, entry.file_id, entry.compliance_type, entry.public]);
    if (product.state === "published") await ctx.db.query("UPDATE market.products SET state='draft' WHERE id=$1", [productId]);
    await audit(ctx.db, "product.files_changed", productId);
    return body.files;
  }),
  route("GET", "/supplier/products/:productId/inventory", "supplier-owner", "Stock balances by tracked configuration", async ctx => {
    const productId = param(ctx, "productId");
    await ownedProduct(ctx.db, ctx.actor, productId);
    return paginate(ctx.db, "SELECT * FROM market.inventory_balances WHERE product_id=$1 ORDER BY configuration_key", [productId], ctx.query);
  }),
  route("POST", "/supplier/products/:productId/inventory-adjustments", "supplier-owner", "Idempotent audited stock adjustment", async ctx => {
    const productId = param(ctx, "productId");
    const product = await ownedProduct(ctx.db, ctx.actor, productId, true);
    requireValue(product.inventory_mode !== "none", 409, "STOCK_UNTRACKED", "Enable inventory tracking first.");
    const body = await ctx.body(z.object({
      configuration: attributes.default({}),
      delta: z.string().regex(/^-?(0|[1-9]\d{0,9})(\.\d{1,4})?$/).refine(value => units(value.replace("-", "")) > 0n),
      reason: z.string().trim().min(3).max(500),
      request_key: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
    }).strict());
    let key = "base";
    if (product.inventory_mode === "configuration") {
      const schema = await one(ctx.db, "SELECT definitions FROM market.attribute_schemas WHERE id=$1", [product.schema_id]);
      validateConfiguration(parse(definitionSchema, schema.definitions), product.allowed_options, product.excluded_combinations, body.configuration);
      key = configurationKey(body.configuration);
    } else requireValue(Object.keys(body.configuration).length === 0, 422, "BASE_STOCK", "Product-level stock must not include a configuration.");
    const previous = await ctx.db.query("SELECT * FROM market.inventory_movements WHERE product_id=$1 AND request_key=$2", [productId, body.request_key]);
    if (previous.rows[0]) {
      const old = previous.rows[0];
      requireValue(old.configuration_key === key && old.reason === body.reason &&
        decimalString(units(String(old.delta).replace("-", ""))) === decimalString(units(body.delta.replace("-", ""))) &&
        old.delta.startsWith("-") === body.delta.startsWith("-"), 409, "IDEMPOTENCY_CONFLICT", "This key was used for a different adjustment.");
      return { movement: old, replayed: true };
    }
    await ctx.db.query("INSERT INTO market.inventory_balances(product_id,configuration_key,configuration) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [productId, key, JSON.stringify(body.configuration)]);
    const balance = await ctx.db.query(`UPDATE market.inventory_balances SET quantity=quantity+$3::numeric
      WHERE product_id=$1 AND configuration_key=$2 AND quantity+$3::numeric>=reserved RETURNING *`, [productId, key, body.delta]);
    requireValue(balance.rows[0], 409, "INSUFFICIENT_STOCK", "This adjustment would reduce stock below zero or reserved quantity.");
    const movement = await one(ctx.db, `INSERT INTO market.inventory_movements(product_id,configuration_key,delta,reason,actor_id,request_key)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING *`, [productId, key, body.delta, body.reason, ctx.actor!.id, body.request_key]);
    await audit(ctx.db, "inventory.adjusted", productId, { movement_id: movement.id });
    return { movement, balance: balance.rows[0], replayed: false };
  }),
];
