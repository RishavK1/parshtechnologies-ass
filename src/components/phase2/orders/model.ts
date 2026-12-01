export type OrderState = "order" | "packed" | "shipped" | "delivered" | "settled" | "cancelled";
export type Funding = "none" | "gateway" | "bank_transfer" | "credit" | "no_payment_required";
export type Line = {
  product_id: string; name: string; sku: string; quantity: string; unit: string;
  configuration: Record<string, string>; unit_price: string; tax_bps: number;
  tax_inclusive: boolean; subtotal: string; tax: string; total: string;
};
export type Snapshot = {
  items: Line[]; currency: string; subtotal: string; tax: string; total: string;
  delivery_fee: string; delivery_tax: string; supplier_payable?: string; commission?: string;
  buyer_business?: { name: string; tax_id: string | null };
  supplier_business?: { name: string; tax_id: string | null };
};
export type DeliveryAddress = {
  label?: string; line1: string; city: string; region: string; postal_code: string; country: string;
};
export type Shipment = { id: string; carrier: string; tracking_reference: string; created_at: string };
export type Order = {
  id: string; buyer_id: string; supplier_id: string; checkout_id: string; state: OrderState;
  funding: Funding; refund_state: string; archived: boolean; created_at: string;
  snapshot: Snapshot; address_snapshot: DeliveryAddress;
};
export type OrderDetail = Order & {
  shipments: Shipment[];
  timeline: { id: string; state: string; reason: string; created_at: string }[];
  readiness: { payment_cleared: boolean; credit_confirmed: boolean; stock_confirmed: boolean; documents_generated: boolean; document_state: string };
};
export type DocumentType = "purchase_order" | "proforma" | "invoice" | "receipt" | "packing_list";
export type OrderDocument = {
  id: string; type: DocumentType; version: number; state: string; filename: string;
  created_at: string; error_code?: string | null; series_number?: string;
};
export type Dispute = {
  id: string; order_id: string; reason: string; state: string; resolution: string | null;
  opened_by: string; resolved_by?: string; created_at: string;
};
export type DisputeDetail = Dispute & {
  messages: { id: string; actor_id: string; message: string; created_at: string }[];
};
export type ReorderItem = {
  product_id: string; quantity: string; configuration: Record<string, string>;
  valid: boolean; price_changed?: boolean; available_quantity?: string | null;
  current?: Line; error?: { code: string; message: string };
};
export type ReorderPreview = { order_id: string; buyer_id: string; preview_hash: string; items: ReorderItem[] };

export function words(value: string) {
  return value.replaceAll("_", " ").replace(/^./, character => character.toUpperCase());
}
export function money(value: string | undefined) {
  if (value === undefined || !Number.isFinite(Number(value))) return "Not recorded";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(value));
}
export function configuration(value: Record<string, string>) {
  return Object.entries(value).map(([key, option]) => `${words(key)}: ${option}`).join(", ") || "Standard configuration";
}
export function nextStage(state: OrderState): "packed" | "shipped" | "delivered" | undefined {
  return ({ order: "packed", packed: "shipped", shipped: "delivered" } as const)[state as "order" | "packed" | "shipped"];
}
export function documentEligible(type: DocumentType, state: OrderState, funding: Funding) {
  if (state === "cancelled") return type === "proforma";
  if (type === "receipt") return funding === "gateway" || funding === "bank_transfer";
  if (type === "packing_list") return ["packed", "shipped", "delivered", "settled"].includes(state);
  return true;
}
export function selectedReorder(preview: ReorderPreview, selected: number[]) {
  const items = preview.items.filter((item, index) => item.valid && selected.includes(index))
    .map(({ product_id, quantity, configuration }) => ({ product_id, quantity, configuration }));
  if (!items.length) throw new Error("Select at least one available item.");
  return { preview_hash: preview.preview_hash, items };
}
export function exactMoney(left: string, right: string) {
  const minor = (value: string) => {
    if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
    const [whole, decimal = ""] = value.split(".");
    return BigInt(whole) * 100n + BigInt(decimal.padEnd(2, "0"));
  };
  return minor(left) !== null && minor(left) === minor(right);
}
export function fundingAmount(value: string) {
  return /^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value);
}
export function validatedText(value: string, label: string, min: number, max: number) {
  const result = value.trim();
  if (result.length < min || result.length > max)
    throw new Error(`${label} must contain ${min} to ${max} characters after removing surrounding spaces.`);
  return result;
}
