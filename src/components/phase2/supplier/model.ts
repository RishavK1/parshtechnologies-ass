export type Definitions = Record<string, { label: string; required: boolean; values: string[] }>;
export type Category = { id: string; name: string; slug: string };
export type CategoryDetail = Category & {
  schema: { id: string; version: number; definitions: Definitions };
  rules: { moq: string; pack_size: string; lead_time_days: number; required_compliance: string[] };
};
export type Product = {
  id: string; supplier_id: string; category_id: string; schema_id: string; sku: string; name: string;
  description: string; unit: string; currency: string; state: string; updated_at: string;
  allowed_options: Record<string, string[]>; excluded_combinations: Record<string, string>[];
  option_adjustments: Record<string, Record<string, string>>;
  moq: string | null; pack_size: string | null; lead_time_days: number | null;
  tax_bps: number; tax_inclusive: boolean; inventory_mode: "none" | "product" | "configuration";
};
export type Tier = { min_quantity: string; unit_price: string };
export type ProductFile = { file_id: string; compliance_type: string | null; public: boolean };
export type Balance = { configuration_key: string; configuration: Record<string, string>; quantity: string; reserved: string };
export const skuPattern = "[A-Za-z0-9][A-Za-z0-9._\\-]{0,79}";

export function fileAssociations(files: ProductFile[]): ProductFile[] {
  return files.map(({ file_id, compliance_type, public: visibility }) => ({ file_id, compliance_type, public: visibility }));
}

export function taxBasisPoints(value: FormDataEntryValue | null): number {
  const text = String(value ?? "");
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(text)) throw new Error("Enter a tax rate from 0 to 100 with up to two decimal places.");
  const [whole, fraction = ""] = text.split(".");
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (bps > 10000) throw new Error("Tax cannot exceed 100%.");
  return bps;
}
export function availableStock(quantity: string, reserved: string): string {
  const fixed = (value: string) => {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, "0").slice(0, 4));
  };
  const amount = fixed(quantity) - fixed(reserved);
  const sign = amount < 0n ? "-" : "";
  const absolute = amount < 0n ? -amount : amount;
  return sign + String(absolute / 10000n) + (absolute % 10000n ? "." + String(absolute % 10000n).padStart(4, "0").replace(/0+$/, "") : "");
}
export function selectionLabel(configuration: Record<string, string>, definitions?: Definitions) {
  return Object.entries(configuration).map(([key, value]) => `${definitions?.[key]?.label ?? key}: ${value}`).join(", ") || "All product stock";
}
