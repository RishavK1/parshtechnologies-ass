import { z } from "zod";
import type { Context, Route } from "../http/router.ts";
import { route } from "../http/router.ts";
import { companyAccess, signedIn, supplierCompany } from "../auth.ts";
import { buyerAccess, command, companyId, event, hideFinancials, now, partyAccess, verifiedBuyer } from "../commerce/shared.ts";
import { linesInput, makeSnapshot, offerLineInput, productConfiguration } from "../commerce/prices.ts";
import { configurationKey } from "../catalogue/configuration.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { dateTime, decimal, id, moneyInput, patchSchema } from "../shared/validation.ts";
import { one, paginate, param } from "../shared/queries.ts";

const rfqInput = z.object({
  buyer_id: id, supplier_id: id, specs: z.string().trim().min(1).max(10000),
  target_price: decimal.nullable().default(null), deadline: dateTime, items: linesInput,
  file_ids: z.array(id).max(10).refine(ids => new Set(ids).size === ids.length).default([]),
}).strict();

async function rfq(ctx: Context, rfqId: string, lock = false) {
  signedIn(ctx.actor);
  const row = await one(ctx.db, `SELECT * FROM market.rfqs WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [rfqId]);
  const side = await partyAccess(ctx, row.buyer_id, row.supplier_id);
  requireValue(side !== "supplier" || row.state !== "draft", 404, "NOT_FOUND", "RFQ not found.");
  return { row, side };
}
async function checkRfq(ctx: Context, body: z.infer<typeof rfqInput>) {
  requireValue(Date.parse(body.deadline) > now(ctx).getTime(), 422, "DEADLINE_PASSED", "Choose a future RFQ deadline.");
  await one(ctx.db, "SELECT company_id FROM market.supplier_profiles WHERE company_id=$1 AND market_private.supplier_live(company_id)", [body.supplier_id]);
  for (const line of body.items) {
    const product = await productConfiguration(ctx, line);
    requireValue(product.supplier_id === body.supplier_id, 422, "SUPPLIER_MISMATCH", "RFQ products must belong to the selected supplier.");
  }
  if (body.file_ids.length) {
    const files = await ctx.db.query(`SELECT id FROM market.files WHERE id=ANY($1::uuid[]) AND company_id=$2 AND purpose='rfq'
      AND state='ready' AND mime_type=ANY($3::text[]) FOR SHARE`,
    [body.file_ids, body.buyer_id, ["application/pdf", "image/png", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]]);
    requireValue(files.rows.length === body.file_ids.length, 422, "INVALID_ATTACHMENTS", "Use confirmed PDF, XLSX or PNG RFQ attachments from this buyer.");
  }
}
async function attachments(ctx: Context, rfqId: string, files: string[]) {
  for (const fileId of files) await ctx.db.query("INSERT INTO market.rfq_files VALUES($1,$2)", [rfqId, fileId]);
}

export const rfqRoutes: Route[] = [
  route("GET", "/rfqs", "buyer/supplier-member", "Scoped RFQ inbox", async ctx => {
    const company = await companyAccess(ctx.db, ctx.actor, companyId(ctx));
    return paginate(ctx.db, `SELECT * FROM market.rfqs WHERE buyer_id=$1 OR (supplier_id=$1 AND state<>'draft') ORDER BY created_at DESC,id`, [company.id], ctx.query);
  }),
  route("POST", "/rfqs", "buyer-member", "Create RFQ draft with custom specification", async ctx => {
    signedIn(ctx.actor);
    const body = await ctx.body(rfqInput);
    await buyerAccess(ctx, body.buyer_id);
    await checkRfq(ctx, body);
    const row = await one(ctx.db, `INSERT INTO market.rfqs(buyer_id,supplier_id,created_by,specs,target_price,deadline,items)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [body.buyer_id, body.supplier_id, ctx.actor!.id, body.specs, body.target_price, body.deadline, JSON.stringify(body.items)]);
    await attachments(ctx, row.id, body.file_ids);
    return row;
  }),
  route("GET", "/rfqs/:rfqId", "buyer/supplier-member", "RFQ specifications, attachments and state", async ctx => {
    const { row } = await rfq(ctx, param(ctx, "rfqId"));
    const files = (await ctx.db.query("SELECT file_id FROM market.rfq_files WHERE rfq_id=$1 ORDER BY file_id", [row.id])).rows;
    return { ...row, attachments: files };
  }),
  route("PATCH", "/rfqs/:rfqId", "buyer-member", "Edit an unsubmitted RFQ draft", async ctx => {
    const { row, side } = await rfq(ctx, param(ctx, "rfqId"), true);
    requireValue(side === "buyer", 403, "BUYER_REQUIRED", "Only the buyer may edit an RFQ.");
    requireValue(row.state === "draft", 409, "RFQ_STATE", "Submitted RFQs use change requests.");
    const patch = await ctx.body(patchSchema(rfqInput.omit({ buyer_id: true, supplier_id: true })));
    const oldFiles = (await ctx.db.query("SELECT file_id FROM market.rfq_files WHERE rfq_id=$1", [row.id])).rows.map(file => file.file_id);
    const body = parse(rfqInput, { buyer_id: row.buyer_id, supplier_id: row.supplier_id, specs: row.specs,
      target_price: row.target_price, deadline: new Date(row.deadline).toISOString(), items: row.items, file_ids: oldFiles, ...patch });
    await checkRfq(ctx, body);
    await ctx.db.query("DELETE FROM market.rfq_files WHERE rfq_id=$1 AND NOT(file_id=ANY($2::uuid[]))", [row.id, body.file_ids]);
    await ctx.db.query("UPDATE market.rfqs SET specs=$2,target_price=$3,deadline=$4,items=$5 WHERE id=$1",
      [row.id, body.specs, body.target_price, body.deadline, JSON.stringify(body.items)]);
    await attachments(ctx, row.id, body.file_ids.filter(fileId => !oldFiles.includes(fileId)));
    return { id: row.id, state: "draft" };
  }),
  route("POST", "/rfqs/:rfqId/submit", "verified-buyer-member", "Submit RFQ to supplier", async ctx => {
    const { row, side } = await rfq(ctx, param(ctx, "rfqId"), true);
    requireValue(side === "buyer", 403, "BUYER_REQUIRED", "Only the buyer may submit.");
    await verifiedBuyer(ctx, row.buyer_id);
    requireValue(row.state === "draft", 409, "RFQ_STATE", "This RFQ has already been submitted.");
    const fileIds = (await ctx.db.query("SELECT file_id FROM market.rfq_files WHERE rfq_id=$1", [row.id])).rows.map(file => file.file_id);
    await checkRfq(ctx, { ...row, deadline: new Date(row.deadline).toISOString(), file_ids: fileIds });
    await ctx.db.query("UPDATE market.rfqs SET state='open' WHERE id=$1", [row.id]);
    await event(ctx.db, "rfq.submitted", row.id, { buyer_id: row.buyer_id, supplier_id: row.supplier_id });
    return { id: row.id, state: "open" };
  }),
  route("POST", "/rfqs/:rfqId/close", "buyer/supplier-owner", "Close an unaccepted RFQ", async ctx => {
    const { row, side } = await rfq(ctx, param(ctx, "rfqId"), true);
    if (side === "supplier") await supplierCompany(ctx.db, ctx.actor, row.supplier_id);
    requireValue(!["accepted", "closed"].includes(row.state), 409, "RFQ_STATE", "An accepted/closed RFQ cannot be closed again.");
    await ctx.db.query("UPDATE market.rfqs SET state='closed' WHERE id=$1", [row.id]);
    return { id: row.id, state: "closed" };
  }),
  route("GET", "/rfqs/:rfqId/messages", "buyer/supplier-member", "Threaded negotiation history", async ctx => {
    const { row } = await rfq(ctx, param(ctx, "rfqId"));
    return paginate(ctx.db, "SELECT * FROM market.rfq_messages WHERE rfq_id=$1 ORDER BY created_at,id", [row.id], ctx.query);
  }),
  route("POST", "/rfqs/:rfqId/messages", "buyer/supplier-member", "Reply in RFQ thread", async ctx => {
    const { row } = await rfq(ctx, param(ctx, "rfqId"), true);
    requireValue(!["draft", "closed"].includes(row.state), 409, "RFQ_STATE", "This thread is not open.");
    const body = await ctx.body(z.object({ message: z.string().trim().min(1).max(5000), parent_id: id.nullable().default(null) }).strict());
    if (body.parent_id) await one(ctx.db, "SELECT id FROM market.rfq_messages WHERE id=$1 AND rfq_id=$2", [body.parent_id, row.id]);
    return one(ctx.db, "INSERT INTO market.rfq_messages(rfq_id,parent_id,actor_id,kind,message) VALUES($1,$2,$3,'message',$4) RETURNING *",
      [row.id, body.parent_id, ctx.actor!.id, body.message]);
  }),
  route("POST", "/rfqs/:rfqId/change-requests", "buyer-member", "Request revision before accepting", async ctx => {
    const { row, side } = await rfq(ctx, param(ctx, "rfqId"), true);
    requireValue(side === "buyer", 403, "BUYER_REQUIRED", "Only the buyer requests revisions.");
    requireValue(row.state === "offered", 409, "RFQ_STATE", "A current unaccepted offer is required.");
    const body = await ctx.body(z.object({ message: z.string().trim().min(1).max(5000) }).strict());
    await ctx.db.query("UPDATE market.rfqs SET state='changes_requested' WHERE id=$1", [row.id]);
    return one(ctx.db, "INSERT INTO market.rfq_messages(rfq_id,actor_id,kind,message) VALUES($1,$2,'change_request',$3) RETURNING *", [row.id, ctx.actor!.id, body.message]);
  }),
  route("GET", "/rfqs/:rfqId/offers", "buyer/supplier-member", "Immutable offer version history", async ctx => {
    const { row, side } = await rfq(ctx, param(ctx, "rfqId"));
    const versions = await paginate(ctx.db, "SELECT * FROM market.offer_versions WHERE rfq_id=$1 ORDER BY version", [row.id], ctx.query);
    return side === "buyer" ? hideFinancials(versions) : versions;
  }),
  route("POST", "/rfqs/:rfqId/offers", "approved-supplier-owner", "Create next versioned counter-offer", async ctx => {
    const rfqId = param(ctx, "rfqId");
    const body = await ctx.body(z.object({
      items: z.array(offerLineInput).min(1).max(50), expires_at: dateTime.optional(),
      delivery_fee: moneyInput.optional(), delivery_tax_bps: z.number().int().min(0).max(10000).default(0),
      message: z.string().trim().min(1).max(5000),
    }).strict());
    const initial = await rfq(ctx, rfqId);
    await supplierCompany(ctx.db, ctx.actor, initial.row.supplier_id, true);
    return command(ctx, `offer:${rfqId}`, body, async () => {
      const { row } = await rfq(ctx, rfqId, true);
      await supplierCompany(ctx.db, ctx.actor, row.supplier_id, true);
      requireValue(["open", "offered", "changes_requested"].includes(row.state), 409, "RFQ_STATE", "This RFQ cannot receive an offer.");
      const maximum = Math.min(now(ctx).getTime() + (ctx.config.offerLifetimeMs ?? 604800000), new Date(row.deadline).getTime());
      const expiry = body.expires_at ? Date.parse(body.expires_at) : maximum;
      requireValue(expiry > now(ctx).getTime() && expiry <= maximum, 422, "OFFER_EXPIRY", "Offer expiry must be within seven days and before the RFQ deadline.");
      const lines = parse(linesInput, body.items.map(({ unit_price: _price, ...line }) => line));
      const requested = new Set(row.items.map((line: { product_id: string }) => line.product_id));
      requireValue(lines.every(line => requested.has(line.product_id)), 422, "OFFER_PRODUCTS", "Offer only the requested supplier products.");
      const negotiated = Object.fromEntries(body.items.map(line => [`${line.product_id}:${configurationKey(line.configuration)}`, line.unit_price]));
      const snapshot = await makeSnapshot(ctx, row.buyer_id, lines, negotiated, body.delivery_fee === undefined ? undefined : { fee: body.delivery_fee, tax_bps: body.delivery_tax_bps });
      requireValue(snapshot.items.every(line => line.supplier_id === row.supplier_id), 422, "SUPPLIER_MISMATCH", "Offer products must belong to this supplier.");
      const offer = await one(ctx.db, "INSERT INTO market.offer_versions(rfq_id,version,snapshot,expires_at,created_by) VALUES($1,$2,$3,$4,$5) RETURNING *",
        [row.id, row.current_version + 1, JSON.stringify(snapshot), new Date(expiry), ctx.actor!.id]);
      await ctx.db.query("UPDATE market.rfqs SET state='offered',current_version=$2 WHERE id=$1", [row.id, offer.version]);
      await ctx.db.query("INSERT INTO market.rfq_messages(rfq_id,actor_id,kind,message) VALUES($1,$2,'offer',$3)", [row.id, ctx.actor!.id, `v${offer.version}: ${body.message}`]);
      await event(ctx.db, "offer.created", offer.id, { rfq_id: row.id, version: offer.version });
      return offer;
    });
  }),
  route("GET", "/offers/:offerId", "buyer/supplier-member", "Read exact offer version", async ctx => {
    signedIn(ctx.actor);
    const offer = await one(ctx.db, "SELECT * FROM market.offer_versions WHERE id=$1", [param(ctx, "offerId")]);
    const { side } = await rfq(ctx, offer.rfq_id);
    return side === "buyer" ? hideFinancials(offer) : offer;
  }),
  route("POST", "/offers/:offerId/accept", "verified-buyer-approver", "Accept exact current offer and log approval", async ctx => {
    const offerId = param(ctx, "offerId");
    signedIn(ctx.actor);
    const initialOffer = await one(ctx.db, "SELECT rfq_id FROM market.offer_versions WHERE id=$1", [offerId]);
    const initial = await rfq(ctx, initialOffer.rfq_id);
    await buyerAccess(ctx, initial.row.buyer_id, true);
    return command(ctx, `accept-offer:${offerId}`, {}, async () => {
      const offer = await one(ctx.db, "SELECT * FROM market.offer_versions WHERE id=$1", [offerId]);
      const { row } = await rfq(ctx, offer.rfq_id, true);
      await buyerAccess(ctx, row.buyer_id, true);
      const existing = (await ctx.db.query("SELECT * FROM market.commercial_acceptances WHERE offer_id=$1", [offerId])).rows[0];
      if (existing) return existing;
      requireValue(row.state === "offered" && row.current_version === offer.version, 409, "STALE_OFFER", "Accept only the latest offer after revisions are complete.");
      requireValue(new Date(offer.expires_at).getTime() > now(ctx).getTime(), 409, "OFFER_EXPIRED", "This offer has expired.");
      const acceptance = await one(ctx.db, `INSERT INTO market.commercial_acceptances(buyer_id,supplier_id,offer_id,accepted_by,accepted_at)
        VALUES($1,$2,$3,$4,$5) RETURNING *`, [row.buyer_id, row.supplier_id, offerId, ctx.actor!.id, now(ctx)]);
      await ctx.db.query("UPDATE market.rfqs SET state='accepted' WHERE id=$1", [row.id]);
      await event(ctx.db, "offer.accepted", offerId, { accepted_by: ctx.actor!.id, version: offer.version });
      return acceptance;
    });
  }),
];
