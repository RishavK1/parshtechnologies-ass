export type ImportType = "buyer_order" | "catalogue" | "price_tiers";
export type Summary = { total: number; valid: number; invalid: number; file_error?: boolean };
export type AppliedResult = { id: string; state: "applied"; applied_operations: number; cart_id: string | null };
export type ImportJob = {
  id: string; company_id: string; created_by: string; type: ImportType;
  state: "uploaded" | "validated" | "invalid" | "applied" | "cancelled";
  summary: Partial<Summary> | null; created_at: string; validation_hash: string | null;
  validated_at: string | null; applied_at: string | null; applied_result: AppliedResult | null;
};
export type ImportRow = {
  row_number: number; source_line: number; valid: boolean;
  errors: { field: string; code: string; message: string }[];
  preview: Record<string, unknown> | null;
};
export type Template = { type: ImportType; headers: { allowed: string[]; required: string[] }; template: string; note: string };
export const importNames: Record<ImportType, string> = {
  buyer_order: "Buyer order", catalogue: "Catalogue", price_tiers: "Price tiers",
};
export function allowedTypes(kind: string): ImportType[] {
  return kind === "buyer" ? ["buyer_order"] : kind === "supplier" ? ["catalogue", "price_tiers"] : [];
}
export function canUpload(company: { kind: string; role: string; company_status: string }) {
  return company.company_status === "active" && (company.kind === "buyer" || company.kind === "supplier" && company.role === "owner");
}
export function canChange(job: ImportJob, company: { company_id: string; kind: string; role: string; company_status: string }, userId: string) {
  return canUpload(company) && job.company_id === company.company_id && allowedTypes(company.kind).includes(job.type) &&
    job.created_by === userId && !["applied", "cancelled"].includes(job.state);
}
export function applyBody(job: ImportJob) {
  if (job.state !== "validated" || !job.validation_hash || !/^[a-f0-9]{64}$/.test(job.validation_hash) ||
    !job.summary || job.summary.file_error || job.summary.invalid !== 0 || typeof job.summary.total !== "number" ||
    !Number.isSafeInteger(job.summary.total) || job.summary.total < 1 || job.summary.total > 200 ||
    job.summary.valid !== job.summary.total) throw new Error("Validate all rows and review a valid preview before applying.");
  return { validation_hash: job.validation_hash };
}
export function summaryText(summary: Partial<Summary> | null) {
  return summary && typeof summary.total === "number" && typeof summary.valid === "number" && typeof summary.invalid === "number"
    ? `${summary.total} total, ${summary.valid} valid, ${summary.invalid} invalid${summary.file_error ? " (file error)" : ""}`
    : "Not yet validated";
}
export function pageCount(page: { total: number; limit: number } | null) {
  return page && page.limit > 0 ? Math.max(1, Math.ceil(page.total / page.limit)) : 1;
}
export function historyPath(companyId: string, page: number) {
  return `/imports?${new URLSearchParams({ company_id: companyId, page: String(page), limit: "20" })}`;
}
/** A failed transport or server response cannot establish that a write rolled back. */
export function uncertainWrite(error: unknown) {
  if (!error || typeof error !== "object" || !("status" in error)) return true;
  const { status, code } = error as { status: number; code?: string };
  return typeof status !== "number" || !Number.isFinite(status) || status === 0 || status === 408 || status >= 500 || code === "INVALID_RESPONSE";
}
export async function readCsvFile(file: Pick<File, "size" | "arrayBuffer">) {
  if (file.size < 1 || file.size > 131072) throw new Error("Choose a UTF-8 CSV file up to 128 KiB.");
  let csv: string;
  try { csv = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw new Error("The file could not be read as UTF-8. Export it as UTF-8 CSV and select it again."); }
  if (!csv.trim() || csv.includes("\0") || csv.includes("\ufffd") || new TextEncoder().encode(csv).byteLength > 131072)
    throw new Error("Use non-empty UTF-8 CSV without null bytes, up to 128 KiB.");
  return csv;
}
