export type Definition = { label: string; required: boolean; values: string[] };
export type AttributeDraft = { key: string; label: string; required: boolean; values: string };
export type Rules = { moq: string; pack_size: string; lead_time_days: number; required_compliance: string[] };
export type Category = { id: string; name: string; slug: string; active: boolean };
export type Schema = { id: string; version: number; definitions: Record<string, Definition> };
export type CategoryDetail = Category & { schema: Schema; schemas: Schema[]; rules: Rules };
export type Commission = { id: string; supplier_id: string | null; category_id: string | null; rate_bps: number; starts_at: string; ends_at: string | null };
export type AdminUser = { id: string; display_name: string; status: string; created_at: string };
export type Business = { id: string; name: string; kind: string; tax_id: string | null; status: string; verification_status: string; created_at: string };
export type AuditEvent = { id: string; actor_id: string | null; action: string; entity_id: string; details: Record<string, unknown>; created_at: string };

export function definitionsFromDraft(rows: AttributeDraft[]): Record<string, Definition> {
  if (rows.length > 30) throw new Error("Use no more than 30 attributes.");
  const result: Record<string, Definition> = {};
  for (const row of rows) {
    const key = row.key.trim(), label = row.label.trim();
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(key) || ["constructor", "prototype", "__proto__"].includes(key))
      throw new Error("Attribute keys must start with a lowercase letter and contain only lowercase letters, numbers or underscores. Reserved keys are not allowed.");
    if (Object.hasOwn(result, key)) throw new Error("Each attribute key must be unique.");
    if (!label || label.length > 160) throw new Error("Each attribute needs a label of 1 to 160 characters.");
    const values = row.values.split("\n").map(value => value.trim()).filter(Boolean);
    if (!values.length || values.length > 100 || values.some(value => value.length > 120) || new Set(values).size !== values.length)
      throw new Error("Each attribute needs 1 to 100 unique options, one per line, up to 120 characters each.");
    result[key] = { label, required: row.required, values };
  }
  return result;
}
export function draftFromDefinitions(definitions: Record<string, Definition>): AttributeDraft[] {
  return Object.entries(definitions).map(([key, value]) => ({ key, label: value.label, required: value.required, values: value.values.join("\n") }));
}
export function rulesFromForm(data: FormData): Rules {
  const positive = (name: string) => {
    const value = String(data.get(name) ?? "").trim();
    if (!/^(0|[1-9]\d{0,9})(\.\d{1,4})?$/.test(value) || !/[1-9]/.test(value)) throw new Error("Minimum order quantity and pack size must be positive decimals with at most four decimal places.");
    return value;
  };
  const lead = String(data.get("lead_time_days") ?? "");
  if (!/^\d+$/.test(lead) || Number(lead) > 3650) throw new Error("Lead time must be a whole number from 0 to 3650 days.");
  const required_compliance = String(data.get("required_compliance") ?? "").split("\n").map(value => value.trim()).filter(Boolean);
  if (required_compliance.length > 20 || required_compliance.some(value => value.length > 80) || new Set(required_compliance).size !== required_compliance.length)
    throw new Error("Use up to 20 unique compliance document types, one per line, up to 80 characters each.");
  return { moq: positive("moq"), pack_size: positive("pack_size"), lead_time_days: Number(lead), required_compliance };
}
export function instant(value: string) {
  const timestamp = new Date(value);
  if (!value || !Number.isFinite(timestamp.getTime())) throw new Error("Choose a valid date and time.");
  return timestamp.toISOString();
}
export function commissionPeriod(rule: Commission, now = Date.now()) {
  if (Date.parse(rule.starts_at) > now) return "scheduled";
  if (rule.ends_at && Date.parse(rule.ends_at) <= now) return "ended";
  return "effective";
}
export function commissionFromForm(data: FormData) {
  const scope = String(data.get("scope"));
  if (!["global", "category", "supplier"].includes(scope)) throw new Error("Choose a commission scope.");
  const target = String(data.get("target_id") ?? "").trim();
  if (scope !== "global" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(target)) throw new Error("Choose a category or enter a valid supplier business ID.");
  const rate = String(data.get("rate") ?? "");
  if (!/^(0|[1-9]\d?)(\.\d{1,2})?$|^100(\.0{1,2})?$/.test(rate)) throw new Error("Commission must be between 0 and 100%, with at most two decimal places.");
  const starts_at = instant(String(data.get("starts_at") ?? ""));
  const end = String(data.get("ends_at") ?? "");
  const ends_at = end ? instant(end) : null;
  if (ends_at && Date.parse(ends_at) <= Date.parse(starts_at)) throw new Error("The end must be later than the start.");
  return { category_id: scope === "category" ? target : null, supplier_id: scope === "supplier" ? target : null, rate_bps: Math.round(Number(rate) * 100), starts_at, ends_at };
}
export function closePeriod(rule: Commission, value: string, now = Date.now()) {
  const ends_at = instant(value), end = Date.parse(ends_at);
  if (end <= Date.parse(rule.starts_at) || end < now) throw new Error("The end must follow the start and cannot be in the past.");
  if (rule.ends_at && end > Date.parse(rule.ends_at)) throw new Error("An existing end can only be shortened, not extended.");
  return { ends_at };
}
export function eventLink(event: Pick<AuditEvent, "action" | "entity_id">): string | null {
  if (/^category\./.test(event.action)) return `/workspaces/admin/categories/${event.entity_id}`;
  if (/^company\./.test(event.action)) return `/workspaces/admin/businesses/${event.entity_id}`;
  if (/^order\./.test(event.action)) return `/workspaces/admin/orders/${event.entity_id}`;
  if (/^verification\./.test(event.action)) return `/workspaces/admin/verifications/${event.entity_id}`;
  return null;
}
