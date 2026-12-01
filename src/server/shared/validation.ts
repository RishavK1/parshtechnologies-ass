import { z } from "zod";

export const id = z.uuid().transform(value => value.toLowerCase());
export const name = z.string().trim().min(1).max(160);
export const decimal = z.string().regex(/^(0|[1-9]\d{0,9})(\.\d{1,4})?$/, "Use a non-negative decimal string with at most four decimal places.");
export const positiveDecimal = decimal.refine(value => /[1-9]/.test(value), "Must be greater than zero.");
export const moneyInput = z.string().regex(/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/, "Use a non-negative money string with at most two decimal places.");
export const basisPoints = z.number().int().min(0).max(10000);
export const attributeKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)
  .refine(key => !["constructor", "prototype", "__proto__"].includes(key), "Use a non-reserved attribute name.");
export const attributes = z.record(attributeKey, z.string().min(1).max(120));
export const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100);
export const dateTime = z.iso.datetime({ offset: true });
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// Patch requests must not apply creation defaults to fields the caller omitted.
export function patchSchema<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape = {} as { [K in keyof T]: z.ZodOptional<T[K]> };
  for (const key of Object.keys(schema.shape) as (keyof T)[]) {
    const field = schema.shape[key];
    const bare = field instanceof z.ZodDefault ? field.removeDefault() : field;
    shape[key] = z.optional(bare) as z.ZodOptional<T[typeof key]>;
  }
  return z.object(shape).strict().refine(value => Object.keys(value).length > 0, "Supply at least one field.");
}

export function pageResult<T>(items: T[], total: number, page: number, limit: number) {
  return { items, total, page, limit };
}
