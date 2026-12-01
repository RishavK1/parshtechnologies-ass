export type CatalogueLine = { product_id: string; quantity: string; configuration: Record<string, string> };
export function cataloguePage(value: string | null) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export function pageCount(page: { total: number; limit: number } | null | undefined) {
  return page && page.limit > 0 ? Math.max(1, Math.ceil(page.total / page.limit)) : 1;
}

export function illustrationKind(slug: string | undefined): "packaging" | "apparel" | "electronics" | "food" | "industrial" | "office" | undefined {
  switch (slug) {
    case "packaging": return "packaging";
    case "apparel-uniforms": return "apparel";
    case "electronic-components": return "electronics";
    case "food-ingredients": return "food";
    case "industrial-supplies": return "industrial";
    case "office-hospitality": return "office";
    default: return undefined;
  }
}

export function previewInput(line: CatalogueLine, company?: string) {
  return { ...line, ...(company ? { buyer_company_id: company } : {}) };
}

export function attributeFilter(raw: string | null): Record<string, string> {
  try {
    const value: unknown = JSON.parse(raw ?? "{}");
    if (!value || Array.isArray(value) || typeof value !== "object") return {};
    return Object.fromEntries(Object.entries(value).filter(([key, value]) =>
      /^[a-z][a-z0-9_]{0,39}$/.test(key) && !["constructor", "prototype", "__proto__"].includes(key) &&
      typeof value === "string" && value.length > 0 && value.length <= 120)) as Record<string, string>;
  } catch { return {}; }
}

export function hasDuplicateLines(lines: CatalogueLine[]) {
  return new Set(lines.map(line => JSON.stringify([line.product_id, Object.entries(line.configuration).sort(([left], [right]) => left.localeCompare(right))]))).size !== lines.length;
}

export function sumPrices(prices: { subtotal: string; tax: string; total: string }[]) {
  const sum = (key: "subtotal" | "tax" | "total") => {
    const cents = prices.reduce((total, price) => {
      const [whole, fraction = ""] = price[key].split(".");
      return total + BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2));
    }, 0n);
    return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
  };
  return { subtotal: sum("subtotal"), tax: sum("tax"), total: sum("total") };
}
