import type { Db } from "../database.ts";
import type { Actor } from "../auth.ts";
import { supplierCompany } from "../auth.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { one } from "../shared/queries.ts";
import { units } from "../shared/money.ts";
import { definitionSchema, productInput } from "./schemas.ts";
import { validateProductOptions } from "./configuration.ts";

export async function ownedProduct(db: Db, actor: Actor | null, productId: string, lock = false) {
  const product = await one(db, `SELECT * FROM market.products WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [productId]);
  await supplierCompany(db, actor, product.supplier_id);
  return product;
}

export async function validateProduct(db: Db, input: unknown) {
  const product = parse(productInput, input);
  const schema = await one(db, `SELECT s.* FROM market.attribute_schemas s JOIN market.categories c ON c.id=s.category_id
    WHERE s.id=$1 AND s.category_id=$2 AND c.active`, [product.schema_id, product.category_id]);
  const definitions = parse(definitionSchema, schema.definitions);
  validateProductOptions(definitions, product.allowed_options, product.excluded_combinations, product.option_adjustments);
  return product;
}

export async function effectiveRules(db: Db, product: Record<string, unknown>) {
  const rules = await one(db, "SELECT * FROM market.category_rules WHERE category_id=$1", [product.category_id]);
  return {
    moq: String(product.moq ?? rules.moq),
    pack_size: String(product.pack_size ?? rules.pack_size),
    lead_time_days: product.lead_time_days ?? rules.lead_time_days,
    required_compliance: rules.required_compliance as string[],
  };
}

export async function lockCategoryRules(db: Db, categoryId: string) {
  // Publishing and rule/tier edits must agree on the same category defaults.
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,17))", [categoryId]);
}

export async function checkPublishable(db: Db, product: Record<string, unknown>) {
  await validateProduct(db, productFields(product));
  const latest = await one(db, "SELECT id FROM market.attribute_schemas WHERE category_id=$1 ORDER BY version DESC LIMIT 1", [product.category_id]);
  requireValue(latest.id === product.schema_id, 409, "STALE_SCHEMA", "Update the product to the current category schema before publishing.");
  const rules = await effectiveRules(db, product);
  const tiers = await db.query("SELECT * FROM market.price_tiers WHERE product_id=$1 ORDER BY min_quantity", [product.id]);
  requireValue(tiers.rows.length > 0 && units(tiers.rows[0].min_quantity) <= units(rules.moq), 422, "MISSING_PRICE", "Add a price tier covering the MOQ.");
  const files = await db.query(`SELECT pf.compliance_type FROM market.product_files pf
    JOIN market.files f ON f.id=pf.file_id WHERE pf.product_id=$1 AND f.state='ready'`, [product.id]);
  requireValue(rules.required_compliance.every(type => files.rows.some(file => file.compliance_type === type)),
    422, "COMPLIANCE_REQUIRED", "Attach all required category compliance documents.");
  return rules;
}

export function productFields(row: Record<string, unknown>) {
  const { id: _id, state: _state, created_at: _created, updated_at: _updated, search_vector: _search, ...input } = row;
  return input;
}
