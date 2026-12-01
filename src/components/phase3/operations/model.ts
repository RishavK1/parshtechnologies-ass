import type { OrderDocument } from "../../phase2/orders/model";

export type Reconciliation = {
  id: string; checkout_id: string; reason: string; state: string;
  resolution: string | null; resolved_by?: string | null;
};
export type Settlement = {
  id: string; order_id: string; supplier_id: string; amount: string;
  state: string; evidence: string | null; order_state?: string;
  open_disputes?: number; open_reconciliations?: number;
};
export type Job = {
  id: string; kind: string; entity_id: string; state: string; attempts: number;
  max_attempts: number; run_at: string; lease_until: string | null; last_error_code: string | null;
};
export type FailedEvent = { event_id: string; error_code: string; attempts: number; kind: string; entity_id: string };
export type Notification = {
  id: string; event_id: string; recipient_company_id: string; state: string;
  provider_reference: string | null; last_error_code: string | null;
  created_at: string; recorded_at: string | null;
};
export function retryAllowed(state: string, errorCode?: string | null) {
  return state === "failed" && errorCode !== "EMAIL_DELIVERY_UNCERTAIN";
}
export function settlementReady(row: Settlement) {
  return row.state === "pending" && row.order_state === "delivered" &&
    row.open_disputes === 0 && row.open_reconciliations === 0;
}
export function settlementHold(row: Settlement) {
  if (row.state !== "pending") return row.state === "settled_demo" ? "Demo confirmation recorded. No bank transfer performed." : "This payable is void.";
  if (row.order_state === undefined || row.open_disputes === undefined || row.open_reconciliations === undefined)
    return "Readiness unavailable. Refresh or review the order; confirmation is disabled.";
  if (row.order_state !== "delivered") return "Delivery is required before demo confirmation.";
  if (row.open_disputes > 0 || row.open_reconciliations > 0) return "Resolve open disputes and payment discrepancies first.";
  return "Delivered with no open disputes or payment discrepancies.";
}
export function revisionAllowed(doc: OrderDocument, documents: OrderDocument[]) {
  return doc.state === "generated" && !documents.some(other => other.type === doc.type && other.version > doc.version);
}
export function settlementPath(companyId?: string) {
  return companyId ? `/supplier/settlements?company_id=${encodeURIComponent(companyId)}` : "/admin/settlements";
}
export function notificationLabel(row: Notification) {
  if (row.state === "uncertain" || row.last_error_code === "EMAIL_DELIVERY_UNCERTAIN") return "SMTP outcome uncertain. Review the sender mailbox before retrying; this is not proof of delivery.";
  if (row.state === "accepted") return "Accepted by SMTP, not confirmed delivered.";
  if (row.state === "recorded") return "Recorded, not confirmed delivered.";
  return row.state === "failed" ? "Failed. Correct the cause before retrying." : "Pending processing. Not confirmed delivered.";
}
