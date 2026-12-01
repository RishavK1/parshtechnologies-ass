export type CategoryKey = "packaging" | "apparel" | "electronics" | "food" | "industrial" | "office";
export type Category = { id: string; name: string; slug: string };
export type Product = {
  id: string; name: string; category_id: string; supplier_id: string;
  unit: string; currency: string; description: string; moq: string | null;
  tax_inclusive: boolean;
  allowed_options: Record<string, string[]>;
  excluded_combinations: Record<string, string>[];
};
export type Detail = Product & {
  schema: { definitions: Record<string, { label: string; required: boolean }> };
  rules: { moq: string; pack_size: string };
  tiers: { min_quantity: string; unit_price: string }[];
};
export type Supplier = { company_id: string; public_name: string; description: string; category_ids: string[] };
export type Price = { subtotal: string; tax: string; total: string; in_stock: boolean; currency: string };

// Presentation order and original illustrative art, not a catalogue snapshot.
export const categories: { key: CategoryKey; slug: string; name: string; short: string }[] = [
  { key: "packaging", slug: "packaging", name: "Packaging", short: "Packaging" },
  { key: "apparel", slug: "apparel-uniforms", name: "Apparel & Uniforms", short: "Apparel" },
  { key: "electronics", slug: "electronic-components", name: "Electronic Components", short: "Electronics" },
  { key: "food", slug: "food-ingredients", name: "Food Ingredients", short: "Food ingredients" },
  { key: "industrial", slug: "industrial-supplies", name: "Industrial Supplies", short: "Industrial" },
  { key: "office", slug: "office-hospitality", name: "Office & Hospitality", short: "Office & hospitality" },
];
export function money(value: string | number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: 2 }).format(Number(value));
}
export function categoryId(items: Category[], key: CategoryKey | "all") {
  return items.find(item => item.slug === categories.find(category => category.key === key)?.slug)?.id;
}
export function artwork(product: Product, items: Category[]): CategoryKey {
  return categories.find(item => item.slug === items.find(category => category.id === product.category_id)?.slug)?.key ?? "industrial";
}
export function productPath(product: Pick<Product, "id">) { return `/catalogue/${encodeURIComponent(product.id)}`; }
export function productsPath(category?: string, query = "", supplier = "", limit = 4) {
  const params = new URLSearchParams({ page: "1", limit: String(Math.min(12, Math.max(1, limit))) });
  if (category) params.set("category_id", category);
  if (query.trim()) params.set("q", query.trim().slice(0, 100));
  if (supplier) params.set("supplier_id", supplier);
  return `/products?${params}`;
}
// This is an explicitly displayed example configuration, not a purchase intent.
// Refuse an excluded first combination; the full configurator handles alternatives.
export function exampleConfiguration(product: Detail): Record<string, string> | null {
  const selection: Record<string, string> = {};
  for (const [key, definition] of Object.entries(product.schema.definitions)) {
    if (!definition.required) continue;
    const value = product.allowed_options[key]?.[0];
    if (!value) return null;
    selection[key] = value;
  }
  if (product.excluded_combinations.some(combination =>
    Object.entries(combination).every(([key, value]) => selection[key] === value))) return null;
  return selection;
}
export function previewInput(product: Detail, quantity: string, configuration: Record<string, string>) {
  return { product_id: product.id, quantity, configuration };
}
