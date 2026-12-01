import type { Db } from "../database.ts";

export async function audit(db: Db, action: string, entityId: string, details: Record<string, unknown> = {}) {
  await db.query(`INSERT INTO market.audit_events (actor_id, action, entity_id, details)
    VALUES (market_private.user_id(), $1, $2, $3)`, [action, entityId, JSON.stringify(details)]);
}
