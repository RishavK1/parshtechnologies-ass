export class RequestError extends Error {
  code: string;
  status: number;
  details?: unknown;
  requestId?: string;
  constructor(message: string, code: string, status: number, details?: unknown, requestId?: string) {
    super(message); this.code = code; this.status = status; this.details = details; this.requestId = requestId;
  }
}
export const AUTH_INVALID_EVENT = "pt:auth-invalid";
function notifyAuthInvalid(path: string, error: RequestError) {
  // Failed sign-in/verification must not invalidate an existing workspace session.
  const publicAuth = /^\/(?:session|auth\/(?:signup|password\/reset|resend|login|verify|refresh))(?:\?|$)/.test(path);
  if (!publicAuth && (error.status === 401 || error.status === 403 && error.code === "ACCOUNT_SUSPENDED") && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<RequestError>(AUTH_INVALID_EVENT, { detail: error }));
  }
}
export async function api<T = unknown>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal; idempotencyKey?: string } = {}): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) abort();
  else options.signal?.addEventListener("abort", abort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const read = !options.method || options.method === "GET";
      reject(new RequestError(read ? "This is taking longer than expected. Check your connection and retry loading this page." : "The server has not confirmed the result. Reload the record to check its state before repeating this action.", "REQUEST_TIMEOUT", 0));
      controller.abort();
    }, 20_000);
  });
  try { return await Promise.race([apiRequest<T>(path, { ...options, signal: controller.signal }), deadline]); }
  finally { clearTimeout(timer); options.signal?.removeEventListener("abort", abort); }
}
async function apiRequest<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal; idempotencyKey?: string }): Promise<T> {
  const response = await fetch("/api/browser" + path, {
    method: options.method ?? "GET",
    credentials: "same-origin", cache: "no-store", signal: options.signal,
    headers: { "x-pt-browser": "1", ...(options.body === undefined ? {} : { "content-type": "application/json" }), ...(options.idempotencyKey ? { "idempotency-key": options.idempotencyKey } : {}) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const payload = await response.json().catch(() => {
    const error = new RequestError("The server returned an unreadable response. Retry the read before repeating any action.", "INVALID_RESPONSE", response.status);
    notifyAuthInvalid(path, error); throw error;
  });
  if (!payload || typeof payload !== "object") {
    const error = new RequestError("The server returned an unreadable response. Retry the read before repeating any action.", "INVALID_RESPONSE", response.status);
    notifyAuthInvalid(path, error); throw error;
  }
  if (!response.ok) {
    const details = Array.isArray(payload.error?.details) ? payload.error.details
      .filter((issue: { field?: unknown; message?: unknown }) => typeof issue.field === "string" && typeof issue.message === "string")
      .map((issue: { field: string; message: string }) => `${issue.field.replaceAll("_", " ")}: ${issue.message}`).join(" ") : "";
    const error = new RequestError(details || payload.error?.message || "The request could not be completed.", payload.error?.code ?? "REQUEST_FAILED", response.status, payload.error?.details, payload.requestId);
    notifyAuthInvalid(path, error); throw error;
  }
  if (path === "/auth/logout" && typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("pt-market-auth"); channel.postMessage("signed-out"); channel.close();
  }
  return payload.data as T;
}
export async function downloadFile(id: string, filename: string, buyerCompanyId?: string) {
  return downloadPrivate(`/files/${id}/download${buyerCompanyId ? `?buyer_company_id=${encodeURIComponent(buyerCompanyId)}` : ""}`, filename);
}
export async function downloadDocument(id: string, filename: string) {
  return downloadPrivate(`/documents/${id}/download`, filename);
}
export async function downloadPrivate(path: string, filename: string) {
  const response = await fetch(`/api/browser${path}`, { cache: "no-store", credentials: "same-origin", headers: { "x-pt-browser": "1" }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const error = new RequestError(payload?.error?.message ?? "This document cannot be downloaded. Please try again.", payload?.error?.code ?? "DOWNLOAD_FAILED", response.status);
    notifyAuthInvalid(path, error); throw error;
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a"); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function uploadPrivateFile(file: File, companyId: string, purpose: "verification" | "product_image" | "compliance" | "rfq") {
  if (file.size < 12 || file.size > 4 * 1024 * 1024) throw new Error("Use a file between 12 bytes and 4 MiB.");
  const intent = await api<{ id: string }>("/files/uploads", { method: "POST", body: {
    company_id: companyId, filename: file.name, mime_type: file.type, size: file.size, purpose,
  } });
  const response = await fetch(`/api/browser/files/${intent.id}/content`, { method: "PUT", credentials: "same-origin", headers: { "x-pt-browser": "1", "content-type": file.type }, body: file, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const error = new RequestError(payload?.error?.message ?? "The upload failed. Select the file again to retry.", payload?.error?.code ?? "UPLOAD_FAILED", response.status);
    notifyAuthInvalid(`/files/${intent.id}/content`, error); throw error;
  }
  await api(`/files/${intent.id}/confirm`, { method: "POST" });
  return { id: intent.id, filename: file.name };
}
export type Membership = {
  id: string; company_id: string; role: "owner" | "member"; name: string;
  kind: "buyer" | "supplier"; verification_status: string; company_status: string;
};
export type Profile = { id: string; display_name: string; status: string; is_admin: boolean; memberships: Membership[] };
export type Company = { id: string; name: string; kind: string; tax_id: string | null; tax_display: string; status: string; verification_status: string };
export type Address = { id: string; label: string; line1: string; city: string; region: string; postal_code: string; country: string };
export type Member = { id: string; user_id: string; role: string; display_name: string };
export type Approver = { id: string; member_id: string };
export type FileRecord = { id: string; filename: string; mime_type: string; state: string; expected_size: number };
export type Verification = { id: string; company_id: string; name?: string; kind?: string; state: string; note: string | null; submitted_at: string; reviewed_at?: string | null; submitted_by: string; files?: FileRecord[] };
export type Page<T> = { items: T[]; page: number; limit: number; total: number };
export const date = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(value)) : "Not yet reviewed";
export function message(error: unknown) { return error instanceof Error ? error.message : "Something went wrong. Please try again."; }
