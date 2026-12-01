import type { Membership, Profile } from "../../workspace/api";

export type ReportFilters = { from: string; to: string; supplier: string };
export const emptyFilters: ReportFilters = { from: "", to: "", supplier: "" };
export type Overview = {
  currency: string; confirmed_orders: number; gmv: string; commission: string;
  fill_rate_by_unit: { unit: string | null; confirmed_quantity: string; fulfilled_quantity: string; fill_rate_percent: string | null }[];
  definitions: { confirmed_orders?: string; date_scope?: string; gmv: string; commission: string; fill_rate: string };
};
export type CategoryRow = { category_id: string; name: string; unit: string | null; orders: number; quantity: string; merchandise_value: string };
export function reportRole(profile: Profile, company?: Membership) {
  if (profile.status !== "active") return null;
  if (company) return company.kind === "supplier" && company.role === "owner" && company.company_status === "active" ? "supplier" : null;
  return profile.is_admin ? "admin" : null;
}
export function reportQuery(filters: ReportFilters, companyId?: string) {
  const query = new URLSearchParams();
  for (const value of [filters.from, filters.to]) {
    if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value))
      throw new Error("Enter valid start and end dates.");
  }
  if (filters.from && filters.to && filters.from > filters.to) throw new Error("Start date must be on or before end date.");
  if (filters.from) query.set("date_from", `${filters.from}T00:00:00.000Z`);
  if (filters.to) query.set("date_to", `${filters.to}T23:59:59.999Z`);
  if (companyId) query.set("company_id", companyId);
  else if (filters.supplier.trim()) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(filters.supplier.trim()))
      throw new Error("Enter a valid supplier business ID.");
    query.set("supplier_id", filters.supplier.trim());
  }
  return query.toString();
}
export const reportMoney = (value: string, currency = "INR") =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(value));

export async function downloadReport(path: string, filename: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(`/api/browser${path}`, { cache: "no-store", credentials: "same-origin", headers: { "x-pt-browser": "1" }, signal: controller.signal });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.error?.message ?? "The export could not be downloaded. Narrow the date range and try again.");
    }
    if (!response.headers.get("content-type")?.includes("text/csv")) throw new Error("The server did not return a CSV file. Try the export again.");
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a"); link.href = url; link.download = filename; link.click();
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  } catch (error) {
    if (controller.signal.aborted) throw new Error("The export timed out. Narrow the date range and try again.");
    throw error;
  } finally { clearTimeout(timer); }
}
