"use client";

import { useEffect, useId, useState } from "react";
import { date, message } from "../../workspace/api";
import type { Membership, Page, Profile } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { ActionForm, Confirmation, Empty, Field, Notice, Panel, Status, Table } from "../../workspace/ui";
import { OrderDocuments } from "./documents";
import { DisputeIndex, DisputeScreen, OrderDisputes } from "./disputes";
import { FundingScreen } from "./funding";
import { configuration, money, nextStage, selectedReorder, words } from "./model";
import type { Order, OrderDetail, ReorderPreview } from "./model";
import { FrozenTerms, Pagination, ReadState, Select, TextArea, text, useApproverAccess, useCommand, useRead } from "./shared";
import "./orders.css";

type Props = { company: Membership | undefined; profile: Profile; section: "orders" | "disputes" | "funding"; segments: string[] };

const businessIdPattern = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

export function OrderScreens({ company, profile, section, segments }: Props) {
  return <div className="p2-orders-view"><OrderContent company={company} profile={profile} section={section} segments={segments} /></div>;
}

function OrderContent({ company, profile, section, segments }: Props) {
  const base = `/workspaces/${company?.company_id ?? "admin"}`;
  const admin = !company && profile.is_admin;
  if (!company && !admin) return <Notice tone="error">Choose a business workspace to view orders.</Notice>;
  if (section === "funding") return admin ? <FundingScreen id={segments[0]} base={base} /> : <Notice tone="error">Funding review requires administrator access.</Notice>;
  if (section === "disputes") return segments[0]
    ? <DisputeScreen key={`${base}/${segments[0]}`} id={segments[0]} base={base} profile={profile} company={company} />
    : <DisputeIndex company={company} base={base} admin={admin} />;
  return segments[0]
    ? <OrderView key={`${base}/${segments[0]}`} id={segments[0]} base={base} company={company} admin={admin} />
    : <OrderList company={company} base={base} />;
}

function OrderList({ company, base }: { company?: Membership; base: string }) {
  const [page, setPage] = useState(1), [status, setStatus] = useState(""), [archived, setArchived] = useState("false");
  const [category, setCategory] = useState(""), [dateFrom, setDateFrom] = useState(""), [dateTo, setDateTo] = useState("");
  const [appliedDates, setAppliedDates] = useState({ from: "", to: "" });
  const [datesOpen, setDatesOpen] = useState(false);
  const datesId = useId();
  const [buyerId, setBuyerId] = useState(""), [supplierId, setSupplierId] = useState("");
  const [appliedBusinesses, setAppliedBusinesses] = useState({ buyer: "", supplier: "" });
  const [businessesOpen, setBusinessesOpen] = useState(false);
  const businessesId = useId();
  const hasFilters = !!(status || archived || category || appliedDates.from || appliedDates.to || dateFrom || dateTo || buyerId || supplierId || appliedBusinesses.buyer || appliedBusinesses.supplier);
  function clearFilters() {
    setStatus(""); setArchived(""); setCategory(""); setAppliedDates({ from: "", to: "" });
    setBuyerId(""); setSupplierId(""); setAppliedBusinesses({ buyer: "", supplier: "" });
    setDateFrom(""); setDateTo(""); setPage(1);
  }
  const categories = useRead<{ id: string; name: string }[]>("/categories");
  const query = new URLSearchParams({ page: String(page), limit: "20" });
  const buyer = company?.kind === "buyer" ? company.company_id : appliedBusinesses.buyer;
  const supplier = company?.kind === "supplier" ? company.company_id : appliedBusinesses.supplier;
  if (buyer) query.set("buyer_id", buyer);
  if (supplier) query.set("supplier_id", supplier);
  if (status) query.set("status", status);
  if (archived) query.set("archived", archived);
  if (category) query.set("category_id", category);
  if (appliedDates.from) query.set("date_from", `${appliedDates.from}T00:00:00.000Z`);
  if (appliedDates.to) query.set("date_to", `${appliedDates.to}T23:59:59.999Z`);
  const read = useRead<Page<Order>>(`/orders?${query}`);
  useEffect(() => {
    if (read.loading || read.error || !read.data) return;
    const lastPage = Math.max(1, Math.ceil(read.data.total / read.data.limit));
    if (page > lastPage) setPage(lastPage);
  }, [read.loading, read.error, read.data, page]);
  return <Panel title="Orders" description="Filter recorded orders and open an order to review terms, fulfilment, documents and disputes.">
    <div className="p2-stack">
      <div className="p2-order-toolbar" role="group" aria-label="Order filters">
        <Select label="Order status" value={status} onChange={value => { setStatus(value); setPage(1); }}><option value="">All statuses</option>{["order", "packed", "shipped", "delivered", "settled", "cancelled"].map(value => <option key={value} value={value}>{words(value)}</option>)}</Select>
        <Select label="Archive" value={archived} onChange={value => { setArchived(value); setPage(1); }}><option value="false">Not archived</option><option value="true">Archived</option><option value="">All orders</option></Select>
        <Select label="Category" value={category} onChange={value => { setCategory(value); setPage(1); }}><option value="">All categories</option>{categories.data?.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}</Select>
        <button className="button button-secondary" type="button" aria-expanded={datesOpen} aria-controls={datesId} onClick={() => setDatesOpen(value => !value)}>Order date{appliedDates.from || appliedDates.to ? " (active)" : ""}</button>
        <button className="button button-secondary" type="button" aria-expanded={businessesOpen} aria-controls={businessesId} onClick={() => setBusinessesOpen(value => !value)}>Business filters{appliedBusinesses.buyer || appliedBusinesses.supplier ? " (active)" : ""}</button>
        {hasFilters && <button className="button button-secondary" type="button" onClick={clearFilters}>Clear filters</button>}
      </div>
      {categories.error && <Notice>Category options could not be loaded. Other filters are available. <button className="button button-secondary" type="button" onClick={categories.reload}>Retry categories</button></Notice>}
      <div className="p2-order-date-panel" id={datesId} hidden={!datesOpen}>
        <ActionForm changeKey={`${dateFrom}/${dateTo}`} submit="Apply date filter" warnOnLeave={false} successMessage="Date filter applied." onSave={async () => {
        if (dateFrom && dateTo && dateFrom > dateTo) throw new Error("The start date must not follow the end date.");
        setAppliedDates({ from: dateFrom, to: dateTo }); setPage(1);
      }}><div className="p2-order-date-fields"><Field label="From (UTC)" type="date" value={dateFrom} onChange={event => setDateFrom(event.target.value)} /><Field label="To (UTC)" type="date" value={dateTo} onChange={event => setDateTo(event.target.value)} /></div></ActionForm>
      </div>
      {(appliedDates.from || appliedDates.to) && <p className="field-hint">Order date (UTC): {appliedDates.from || "Any start date"} to {appliedDates.to || "Any end date"}.</p>}
      <div className="p2-order-date-panel p2-order-business-panel" id={businessesId} hidden={!businessesOpen}>
        <ActionForm changeKey={`${buyerId}/${supplierId}`} submit="Apply business filters" warnOnLeave={false} successMessage="Business filters applied." onSave={async () => {
          const buyer = company?.kind === "buyer" ? "" : buyerId.trim();
          const supplier = company?.kind === "supplier" ? "" : supplierId.trim();
          if (buyer && !businessIdPattern.test(buyer)) throw new Error("Enter a valid buyer business UUID or leave it blank.");
          if (supplier && !businessIdPattern.test(supplier)) throw new Error("Enter a valid supplier business UUID or leave it blank.");
          setAppliedBusinesses({ buyer: buyer.toLowerCase(), supplier: supplier.toLowerCase() }); setPage(1);
        }}>
          <p className="field-hint">Advanced manual filters. Enter business UUIDs, not names. Leave blank to include all matching businesses.</p>
          {company && <p className="field-hint">The {company.kind} is fixed to this workspace: {company.company_id}.</p>}
          {company?.kind !== "buyer" && <Field label="Buyer business UUID" value={buyerId} maxLength={36} autoCapitalize="none" spellCheck={false} onChange={event => setBuyerId(event.target.value)} />}
          {company?.kind !== "supplier" && <Field label="Supplier business UUID" value={supplierId} maxLength={36} autoCapitalize="none" spellCheck={false} onChange={event => setSupplierId(event.target.value)} />}
        </ActionForm>
      </div>
      <ReadState {...read} retry={read.reload} />
      {read.data && !read.loading && (read.data.items.length ? <><Table caption="Orders" headers={["Order", "Buyer", "Supplier", "Status", "Funding", "Total", "Created", "Action"]}>{read.data.items.map(order => <tr key={order.id}><td>{order.id}{order.archived && <p>Archived</p>}</td><td>{order.snapshot.buyer_business?.name ?? "Not recorded"}</td><td>{order.snapshot.supplier_business?.name ?? "Not recorded"}</td><td><Status value={order.state} /></td><td>{words(order.funding)}</td><td>{money(order.snapshot.total)}</td><td>{date(order.created_at)}</td><td><WorkspaceLink href={`${base}/orders/${order.id}`}>View order</WorkspaceLink></td></tr>)}</Table><Pagination page={page} totalPages={Math.ceil(read.data.total / read.data.limit)} onChange={setPage} /></> : <Empty title="No orders match these filters" action={hasFilters && <button type="button" className="button button-secondary" onClick={clearFilters}>Clear filters</button>}>Try another status, business, category or date range.</Empty>)}
    </div>
  </Panel>;
}

function OrderView({ id, base, company, admin }: { id: string; base: string; company?: Membership; admin: boolean }) {
  const read = useRead<OrderDetail>(`/orders/${id}`);
  const approvers = useApproverAccess(company);
  const [archive, setArchive] = useState(false);
  const command = useCommand();
  const order = read.data;
  if (order && company && order.buyer_id !== company.company_id && order.supplier_id !== company.company_id)
    return <Notice tone="error">This order is not part of this workspace. Open it from the correct business.</Notice>;
  const buyer = company?.kind === "buyer" && order?.buyer_id === company.company_id;
  const canCancel = admin || (buyer && company?.verification_status === "approved" && (company.role === "owner" || approvers.allowed));
  const canFulfil = admin || (company?.kind === "supplier" && company.role === "owner" && company.verification_status === "approved");
  const disabled = read.loading || !!read.error;
  return <div className="p2-stack"><WorkspaceLink href={`${base}/orders`}>Back to orders</WorkspaceLink><ReadState {...read} retry={read.reload} />
    {order && <>
      <Panel title={`Order ${order.id}`} description={`Created ${date(order.created_at)}`} action={<button type="button" className="button button-secondary" disabled={read.loading} onClick={read.reload}>Refresh order</button>}>
        <div className="p2-stack"><div className="p2-actions"><Status value={order.state} /><span>Funding: {words(order.funding)}</span>{order.archived && <span>Archived</span>}</div>
          <Notice title="Test Mode">Funding and documents belong to a demonstration workflow. Tracking is recorded manually. No courier booking, live payout or automatic refund is performed.</Notice>
          {order.refund_state !== "none" && <Notice title="Refund review">{words(order.refund_state)}. Cancellation does not send a refund. Any required refund needs manual review outside this workflow.</Notice>}
          <dl className="p2-summary"><div><dt>Payment cleared</dt><dd>{order.readiness.payment_cleared ? "Confirmed" : "Not money-funded"}</dd></div><div><dt>Credit approval</dt><dd>{order.readiness.credit_confirmed ? "Confirmed" : "Not used"}</dd></div><div><dt>Stock</dt><dd>{order.readiness.stock_confirmed ? "Confirmed" : "Released after cancellation"}</dd></div><div><dt>Purchase order and invoice</dt><dd>{order.readiness.documents_generated ? "Generated" : "Pending generation"}</dd></div></dl>
          {canFulfil && nextStage(order.state) && <p>Next step: {order.state === "packed" && !order.shipments.length ? "save shipment tracking, then mark shipped." : `mark ${nextStage(order.state)}.`}</p>}
          <nav className="p2-actions" aria-label="Order sections"><a href="#order-terms">Accepted terms</a><a href="#order-fulfilment">Fulfilment</a><a href="#order-timeline">Timeline</a><a href="#order-documents">Documents</a><a href="#order-disputes">Disputes</a>{order.state === "order" && (admin || buyer) && <a href="#order-cancel">Cancel order</a>}</nav>
        </div>
      </Panel>
      <div id="order-terms"><Panel title="Accepted terms"><FrozenTerms snapshot={order.snapshot} address={order.address_snapshot} /></Panel></div>
      <div id="order-fulfilment"><Fulfilment order={order} canFulfil={!!canFulfil} disabled={disabled} reload={read.reload} /></div>
      <div id="order-timeline"><Panel title="Timeline">{order.timeline.length ? <ol className="p2-timeline">{order.timeline.map(event => <li key={event.id}><strong>{words(event.state)}</strong><time dateTime={event.created_at}>{date(event.created_at)} {new Date(event.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</time><p className="p2-preserve">{event.reason}</p></li>)}</ol> : <Empty title="No status events recorded">The current order status is shown above.</Empty>}</Panel></div>
      <div id="order-documents"><OrderDocuments order={order} admin={admin} disabled={disabled} /></div>
      <div id="order-disputes"><OrderDisputes orderId={id} base={base} disabled={disabled} /></div>
      {["packed", "shipped", "delivered", "settled"].includes(order.state) && (buyer || admin) && <Notice>Cancellation is no longer available after packing. Use the order dispute discussion to raise an issue.</Notice>}
      {order.state === "order" && (admin || buyer) && <div id="order-cancel"><Panel title="Cancel order" description="Cancellation is only allowed before packing. Funded orders can require a manual refund review.">
        {canCancel ? <div className="p2-form-rail"><ActionForm submit="Cancel order" disabled={disabled} successMessage="Order cancellation recorded. Review its refund status above." onSave={async data => {
          await command(`/orders/${id}/cancel`, { reason: text(data, "reason", 3, 1000) }); read.reload();
        }}><TextArea label="Cancellation reason" name="reason" minLength={3} maxLength={1000} /><label className="p2-check"><input required type="checkbox" />Cancel this order and release its stock. No automatic refund will be sent.</label></ActionForm></div> : <><Notice>{approvers.loading ? "Checking your designated approver access…" : "A verified buyer owner or designated approver must cancel this order."}</Notice>{approvers.error && <ReadState {...approvers} retry={approvers.reload} />}</>}
      </Panel></div>}
      {buyer && <Reorder order={order} base={base} disabled={disabled} />}
      {!order.archived && ["delivered", "settled", "cancelled"].includes(order.state) && <Panel title="Archive order" description="Archiving keeps the order, documents and discussion in the audit history. It does not delete them."><button type="button" className="button button-secondary" disabled={disabled} onClick={() => setArchive(true)}>Archive order</button><Confirmation open={archive} title="Archive this order?" label="Archive order" onCancel={() => setArchive(false)} onConfirm={async () => { await command(`/orders/${id}/archive`); read.reload(); }}>The order will appear under the archived filter. Its history stays available.</Confirmation></Panel>}
    </>}
  </div>;
}

function Fulfilment({ order, canFulfil, disabled, reload }: { order: OrderDetail; canFulfil: boolean; disabled: boolean; reload: () => void }) {
  const command = useCommand();
  const [working, setWorking] = useState(false);
  const next = nextStage(order.state), shipment = order.shipments[0];
  const canAdvance = !!next && (next !== "shipped" || !!shipment);
  return <Panel title="Fulfilment and tracking" description="Advance one stage at a time. Carrier and tracking references are manually recorded, not live courier updates.">
    <div className="p2-stack">
      {order.shipments.length ? <Table caption="Recorded shipments" headers={["Carrier", "Tracking reference", "Added"]}>{order.shipments.map(item => <tr key={item.id}><td>{item.carrier}</td><td>{item.tracking_reference}</td><td>{date(item.created_at)}</td></tr>)}</Table> : <p>No shipment tracking recorded.</p>}
      {canFulfil && order.state === "packed" && <div className="p2-form-rail"><ActionForm key={shipment ? `${shipment.id}/${shipment.carrier}/${shipment.tracking_reference}` : "new"} submit={shipment ? "Update tracking" : "Save shipment tracking"} disabled={disabled || working} successMessage="Tracking saved. You can now mark the order shipped." onSave={async data => {
        setWorking(true);
        try { await command(`/orders/${order.id}/shipments${shipment ? `/${shipment.id}` : ""}`, { carrier: text(data, "carrier", 1, 150), tracking_reference: text(data, "tracking_reference", 1, 200) }, shipment ? "PATCH" : "POST"); reload(); }
        finally { setWorking(false); }
      }}><Field label="Carrier" name="carrier" defaultValue={shipment?.carrier} required maxLength={150} /><Field label="Tracking reference" name="tracking_reference" defaultValue={shipment?.tracking_reference} required maxLength={200} /><p className="field-hint">Tracking can be corrected while packed. It becomes historical after shipping. If saving fails, refresh the order before retrying.</p></ActionForm></div>}
      {canFulfil && next && <div className="p2-form-rail"><ActionForm key={next} submit={`Mark ${next}`} disabled={disabled || working || !canAdvance} successMessage="Order status updated." onSave={async data => {
        setWorking(true);
        try { await command(`/orders/${order.id}/transitions`, { state: next, reason: text(data, "reason", 1, 1000) }); reload(); }
        finally { setWorking(false); }
      }}>
        {next === "shipped" && !shipment && <Notice>Save shipment tracking before marking this order shipped.</Notice>}
        <TextArea name="reason" label={`Reason for marking ${next}`} maxLength={1000} />
        <label className="p2-check"><input type="checkbox" required />{next === "packed" ? "The items have been packed. A packing-list request will be queued." : next === "shipped" ? "The goods have been handed to the recorded carrier." : "Delivery has been confirmed."}</label>
      </ActionForm></div>}
      {!canFulfil && next && <p className="p2-muted">An approved supplier owner or administrator manages fulfilment.</p>}
      {["shipped", "delivered", "settled"].includes(order.state) && <p className="field-hint">Tracking is historical and can no longer be edited.</p>}
    </div>
  </Panel>;
}

function Reorder({ order, base, disabled }: { order: OrderDetail; base: string; disabled: boolean }) {
  const command = useCommand();
  const [preview, setPreview] = useState<ReorderPreview>();
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [applied, setApplied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  async function loadPreview() {
    if (busy || disabled) return;
    setBusy(true); setError(""); setConfirmed(false); setApplied(false); setPreview(undefined);
    try {
      const result = await command<ReorderPreview>(`/orders/${order.id}/reorder/preview`);
      setPreview(result); setSelected(result.items.flatMap((item, index) => item.valid ? [index] : []));
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <Panel title="Reorder at current terms" description="Review current prices and availability before adding original quantities to your cart. Existing matching cart lines will use these quantities. This does not place or pay for another order.">
    <div className="p2-stack"><div><button type="button" className="button button-secondary" disabled={busy || disabled} onClick={() => void loadPreview()}>{busy ? "Checking current terms…" : preview ? "Refresh current terms" : "Preview current terms"}</button></div>
      {error && <Notice tone="error">{error} Refresh the preview if terms have changed.</Notice>}
      {preview && <><Table caption="Current reorder terms" headers={["Select", "Item and configuration", "Original unit price", "Current unit price", "Current line total", "Availability"]}>{preview.items.map((item, index) => {
        const original = order.snapshot.items[index];
        return <tr key={index}><td><label className="p2-check-target"><input aria-label={`Reorder ${original?.name ?? "item"} ${index + 1}`} type="checkbox" checked={selected.includes(index)} disabled={!item.valid || applied || busy} onChange={event => { setSelected(previous => event.target.checked ? [...previous, index] : previous.filter(value => value !== index)); setConfirmed(false); }} /></label></td><td>{item.current?.name ?? original?.name ?? item.product_id}<br />{configuration(item.configuration)}<br />{item.quantity} {item.current?.unit ?? original?.unit}</td><td>{money(original?.unit_price)}</td><td>{money(item.current?.unit_price)}{item.price_changed && <p>Price changed</p>}</td><td>{money(item.current?.total)}</td><td>{item.valid ? item.available_quantity === null ? "No stock limit" : `${item.available_quantity ?? "Available"} available` : item.error?.message ?? "Insufficient stock"}</td></tr>;
      })}</Table>
        {applied ? <Notice tone="success">Items added at current terms. <WorkspaceLink href={`${base}/cart`}>Review cart</WorkspaceLink></Notice> : <div className="p2-form-rail"><ActionForm changeKey={JSON.stringify(selected)} submit="Add selected items to cart" disabled={disabled || busy || !selected.length || !confirmed} successMessage="Selected items added at current terms." onSave={async () => {
          setBusy(true);
          try { await command(`/orders/${order.id}/reorder`, selectedReorder(preview, selected)); setApplied(true); }
          finally { setBusy(false); }
        }}><label className="p2-check"><input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I reviewed the current prices and availability. New checkout terms, including delivery charges, will need acceptance.</label></ActionForm></div>}
      </>}
    </div>
  </Panel>;
}
