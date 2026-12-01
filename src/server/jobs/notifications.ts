import type { Db } from "../database.ts";

export function notificationText(kind: string, reference: string, realEmail = false) {
  const labels: Record<string, string> = {
    "rfq.submitted": "New request for quotation", "offer.created": "New supplier offer",
    "offer.accepted": "Offer accepted", "order.confirmed": "Order confirmed", "order.packed": "Order packed",
    "order.shipped": "Order shipped", "order.delivered": "Order delivered", "order.cancelled": "Order cancelled",
    "dispute.opened": "Order dispute opened", "dispute.resolved": "Order dispute resolved",
  };
  const label = labels[kind];
  if (!label) return null;
  return { subject: `PT Market: ${label}`, body: `${label}.\nReference: ${reference}\nSign in to PT Market to view the details.\n${
    realEmail ? "Assignment demonstration. Gateway payments use test mode; no real money moves." : "DEMO: recorded locally, not delivered by email."}` };
}

export async function recipients(db: Db, event: { kind: string; entity_id: string; payload: Record<string, unknown> }): Promise<string[]> {
  if (event.kind === "rfq.submitted") return [String(event.payload.supplier_id)];
  if (event.kind.startsWith("offer.")) {
    const row = (await db.query(`SELECT r.buyer_id,r.supplier_id FROM market.offer_versions o JOIN market.rfqs r ON r.id=o.rfq_id WHERE o.id=$1`, [event.entity_id])).rows[0];
    return row ? [event.kind === "offer.created" ? row.buyer_id : row.supplier_id] : [];
  }
  if (event.kind.startsWith("order.")) {
    const row = (await db.query("SELECT buyer_id,supplier_id FROM market.orders WHERE id=$1", [event.entity_id])).rows[0];
    return row ? [row.buyer_id, row.supplier_id] : [];
  }
  if (event.kind.startsWith("dispute.")) {
    const row = (await db.query("SELECT buyer_id,supplier_id FROM market.orders WHERE id=$1", [event.payload.order_id])).rows[0];
    return row ? [row.buyer_id, row.supplier_id] : [];
  }
  return [];
}
