import { z } from "zod";
import { attributeKey, attributes, basisPoints, decimal, id, name, patchSchema, positiveDecimal, slug } from "../shared/validation.ts";

const attributeName = attributeKey;
export const definitionSchema = z.record(attributeName, z.object({
  label: name,
  required: z.boolean(),
  values: z.array(z.string().trim().min(1).max(120)).min(1).max(100)
    .refine(values => new Set(values).size === values.length, "Values must be unique."),
}).strict()).refine(value => Object.keys(value).length <= 30, "At most 30 attributes.");
export type Definitions = z.infer<typeof definitionSchema>;
export const categoryInput = z.object({ name, slug }).strict();
export const rulesInput = z.object({
  moq: positiveDecimal,
  pack_size: positiveDecimal,
  lead_time_days: z.number().int().min(0).max(3650),
  required_compliance: z.array(z.string().trim().min(1).max(80)).max(20)
    .refine(items => new Set(items).size === items.length, "Compliance types must be unique."),
}).strict();
export const schemaInput = z.object({ definitions: definitionSchema }).strict();
export const productInput = z.object({
  supplier_id: id,
  category_id: id,
  schema_id: id,
  sku: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/),
  name,
  description: z.string().trim().max(10000).default(""),
  unit: z.enum(["piece", "kg", "g", "litre", "metre", "pack", "box"]).default("piece"),
  currency: z.literal("INR").default("INR"),
  allowed_options: z.record(attributeName, z.array(z.string().min(1).max(120)).min(1).max(100)
    .refine(items => new Set(items).size === items.length, "Options must be unique.")).default({}),
  excluded_combinations: z.array(attributes).max(100).default([]),
  option_adjustments: z.record(attributeName, z.record(z.string().min(1).max(120), decimal)).default({}),
  moq: positiveDecimal.nullable().default(null),
  pack_size: positiveDecimal.nullable().default(null),
  lead_time_days: z.number().int().min(0).max(3650).nullable().default(null),
  tax_bps: basisPoints,
  tax_inclusive: z.boolean().default(false),
  inventory_mode: z.enum(["none", "product", "configuration"]).default("none"),
}).strict();
export const productPatch = patchSchema(productInput.omit({ supplier_id: true }));
export type ProductInput = z.infer<typeof productInput>;
export const tierInput = z.object({
  tiers: z.array(z.object({ min_quantity: positiveDecimal, unit_price: decimal }).strict()).min(1).max(100),
}).strict();
