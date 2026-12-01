"use client";

import { useState } from "react";
import type { Membership } from "../../workspace/api";
import { date, message } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { requestNavigation } from "../../workspace/guard";
import { Notice, Panel, Status, Table } from "../../workspace/ui";
import { ReadState, Select, TextArea, text, useRead } from "../../phase2/orders/shared";
import { money } from "../../phase2/orders/model";
import type { Dispute, OrderDetail } from "../../phase2/orders/model";
import type { Page } from "../../workspace/api";
import type { FailedEvent, Job, Notification, Reconciliation, Settlement } from "./model";
import { notificationLabel, retryAllowed, settlementHold, settlementPath, settlementReady } from "./model";
import { CommandForm, downloadOperationsFile, QueueState, Refresh, useQueue } from "./shared";

export function DisputesQueue() {
  const [state, setState] = useState("open");
  const read = useQueue<Dispute & { buyer_id?: string; supplier_id?: string }>(`/admin/disputes${state ? `?state=${state}` : ""}`);
  return <Panel title="Disputes" description="Review the order and discussion before recording a decision." action={<Refresh busy={read.loading} onClick={read.reload} />}>
    <div className="ops-toolbar"><Select label="Dispute status" value={state} onChange={setState}><option value="open">Open</option><option value="resolved">Resolved</option><option value="">All statuses</option></Select></div>
    <QueueState read={read}>{data => <Table caption="Global disputes" headers={["Issue", "Order and parties", "Status", "Opened", "Action"]}>{data.items.map(row => <tr key={row.id}>
      <td>{row.reason}</td><td><WorkspaceLink href={`/workspaces/admin/orders/${row.order_id}`}>{row.order_id}</WorkspaceLink>{row.buyer_id && <p>Buyer: {row.buyer_id}</p>}{row.supplier_id && <p>Supplier: {row.supplier_id}</p>}</td><td><Status value={row.state} /></td><td>{date(row.created_at)}</td><td><WorkspaceLink href={`/workspaces/admin/disputes/${row.id}`}>Review discussion</WorkspaceLink></td>
    </tr>)}</Table>}</QueueState>
  </Panel>;
}

export function ReconciliationQueue({ selectedId }: { selectedId?: string }) {
  const read = useQueue<Reconciliation>("/admin/payment-reconciliations");
  return <Panel title="Payment reconciliation" description="Record evidence for payment discrepancies. This does not issue a refund, charge a payment or transfer money." action={<Refresh busy={read.loading} onClick={read.reload} />}>
    {selectedId && <Notice>Find case {selectedId} in the paginated queue. The API does not provide a separate case detail read.</Notice>}
    <QueueState read={read}>{data => <Table caption="Payment discrepancies" headers={["Case and checkout", "Reason", "Status", "Evidence and action"]}>{data.items.map(row => <tr key={row.id}>
      <td>{row.id}<br /><WorkspaceLink href={`/workspaces/admin/funding/${row.checkout_id}`}>Review checkout {row.checkout_id}</WorkspaceLink></td>
      <td>{row.reason}</td><td><Status value={row.state} /></td><td>{row.resolution && <p className="ops-evidence">{row.resolution}</p>}
        {row.state === "open" && <details><summary>Record manual resolution</summary><div className="ops-stack">
          <CommandForm path={`/admin/payment-reconciliations/${row.id}/resolve`} body={data => ({ resolution: text(data, "resolution", 10, 3000) })} title="Record manual resolution?" description={`Resolve case ${row.id} with the evidence entered. No external refund or transfer will be performed.`} label="Record resolution" context={read.data} reload={read.reload}>
            <TextArea label="Evidence and resolution" name="resolution" minLength={10} maxLength={3000} hint="Include provider or bank references and the outcome of your manual checks. Never include payment credentials." />
          </CommandForm>
        </div></details>}
      </td>
    </tr>)}</Table>}</QueueState>
  </Panel>;
}

export function SettlementsQueue({ company }: { company?: Membership }) {
  const read = useQueue<Settlement>(settlementPath(company?.company_id));
  const [exporting, setExporting] = useState(false), [error, setError] = useState("");
  const base = company ? `/workspaces/${company.company_id}` : "/workspaces/admin";
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  async function exportLedger() {
    setExporting(true); setError("");
    try {
      const query = new URLSearchParams();
      if (company) query.set("company_id", company.company_id);
      if (from) query.set("date_from", `${from}T00:00:00.000Z`);
      if (to) query.set("date_to", `${to}T23:59:59.999Z`);
      await downloadOperationsFile(`${company ? "/supplier" : "/admin"}/exports/settlements?${query}`, "settlements.csv");
    } catch (error) { setError(message(error)); } finally { setExporting(false); }
  }
  return <Panel title="Settlements" description="Demonstration payable ledger. Demo confirmation records evidence only. No bank transfer is performed." action={<Refresh busy={read.loading} onClick={read.reload} />}>
    {error && <Notice tone="error">{error}</Notice>}
    {(!company || company.role === "owner") && <details><summary>Export ledger</summary><div className="ops-toolbar">
      <div className="app-field"><label htmlFor="ops-export-from">Orders from</label><input id="ops-export-from" type="date" value={from} onChange={event => setFrom(event.target.value)} /></div>
      <div className="app-field"><label htmlFor="ops-export-to">Orders through</label><input id="ops-export-to" type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></div>
      <button type="button" className="button button-secondary" disabled={exporting || (!!from && !!to && from > to)} onClick={() => void exportLedger()}>{exporting ? "Exporting…" : "Download CSV"}</button><p>Exports include at most 1,000 records. Narrow the order dates if the export is too large.</p>
    </div></details>}
    <QueueState read={read}>{data => company && data.items.some(row => row.supplier_id !== company.company_id)
      ? <Notice tone="error">These records do not match this supplier workspace. They have been hidden. Refresh or contact an administrator.</Notice>
      : <Table caption="Settlement ledger" headers={["Order", "Supplier", "Payable (INR)", "Status", "Evidence and eligibility"]}>{data.items.map(row => <tr key={row.id}>
        <td><WorkspaceLink href={`${base}/orders/${row.order_id}`}>{row.order_id}</WorkspaceLink></td><td>{row.supplier_id}</td><td>{money(row.amount)}</td><td><Status value={row.state} /></td>
        <td><p>{row.state === "pending" ? "Review delivery and open holds before demo confirmation." : settlementHold(row)}</p>{row.evidence && <p className="ops-evidence">{row.evidence}</p>}
          {!company && row.state === "pending" && <SettlementReview row={row} reload={read.reload} />}
        </td>
      </tr>)}</Table>}</QueueState>
  </Panel>;
}

function SettlementReview({ row, reload }: { row: Settlement; reload: () => void }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}><summary>Review demo eligibility</summary>{open && <SettlementEvidence row={row} reload={reload} />}</details>;
}
function SettlementEvidence({ row, reload }: { row: Settlement; reload: () => void }) {
  const order = useRead<OrderDetail>(`/orders/${row.order_id}`);
  const disputes = useRead<Page<Dispute>>(`/admin/disputes?state=open&order_id=${row.order_id}&page=1&limit=1`);
  const funding = useRead<{ id: string; reconciliations: { id: string; state: string }[] }>(order.data ? `/admin/checkouts/${order.data.checkout_id}` : null);
  const disabled = order.loading || !!order.error || disputes.loading || !!disputes.error || funding.loading || !!funding.error;
  const reviewed: Settlement = { ...row, order_state: order.data?.state, open_disputes: disputes.data?.total,
    open_reconciliations: funding.data?.reconciliations.filter(item => item.state === "open").length };
  const refresh = () => { order.reload(); disputes.reload(); funding.reload(); };
  return <div className="ops-stack">
    <ReadState {...order} retry={order.reload} /><ReadState {...disputes} retry={disputes.reload} /><ReadState {...funding} retry={funding.reload} />
    {!disabled && <p>{settlementHold(reviewed)}</p>}
    <Refresh busy={disabled && (order.loading || disputes.loading || funding.loading)} onClick={refresh} />
    <CommandForm path={`/admin/settlements/${row.id}/confirm-demo`} body={data => ({ evidence: text(data, "evidence", 3, 2000) })} title="Record demo settlement?" description={`Record demo confirmation for order ${row.order_id}, payable ${money(row.amount)}. The server rechecks delivery, disputes and payment discrepancies. No bank transfer will be performed.`} label="Confirm demo settlement" disabled={disabled || !settlementReady(reviewed)} context={funding.data} reload={() => { refresh(); reload(); }}>
      <TextArea label="Supporting evidence" name="evidence" minLength={3} maxLength={2000} />
      <label className="ops-check"><input type="checkbox" required />I reviewed delivery and payment evidence. This is a demo record only.</label>
    </CommandForm>
  </div>;
}

export function OperationsQueue({ initialTab }: { initialTab?: string }) {
  const [tab, setTab] = useState(["jobs", "events", "notifications"].includes(initialTab ?? "") ? initialTab! : "jobs");
  return <div className="ops-stack"><div className="ops-toolbar"><Select label="Operations queue" value={tab} onChange={async value => { if (await requestNavigation()) setTab(value); }}><option value="jobs">Jobs</option><option value="events">Failed events</option><option value="notifications">Email</option></Select></div>
    {tab === "jobs" ? <JobsQueue /> : tab === "events" ? <EventsQueue /> : <NotificationsQueue />}
  </div>;
}
function JobsQueue() {
  const [state, setState] = useState("failed"), [kind, setKind] = useState("");
  const query = new URLSearchParams();
  if (state) query.set("state", state);
  if (kind) query.set("kind", kind);
  const read = useQueue<Job>(`/admin/jobs?${query}`);
  return <Panel title="Background jobs" description="The scheduler processes pending jobs. Only failed jobs can be manually retried after correcting their cause." action={<Refresh busy={read.loading} onClick={read.reload} />}>
    <div className="ops-toolbar"><Select label="Job status" value={state} onChange={async value => { if (await requestNavigation()) setState(value); }}><option value="">All statuses</option>{["failed", "pending", "running", "completed"].map(value => <option key={value} value={value}>{value}</option>)}</Select><Select label="Job type" value={kind} onChange={async value => { if (await requestNavigation()) setKind(value); }}><option value="">All job types</option><option value="document">Document</option><option value="notification">Notification</option></Select></div>
    <QueueState read={read}>{data => <Table caption="Durable background jobs" headers={["Job and entity", "Status", "Attempts", "Schedule and lease", "Error and action"]}>{data.items.map(row => <tr key={row.id}>
      <td>{row.kind}<br />{row.id}<br />Entity: {row.entity_id}<Diagnostics kind="job" id={row.id} /></td>
      <td><Status value={row.state} /></td><td>{row.attempts} of {row.max_attempts}</td><td>Run: {date(row.run_at)}<br />Lease: {row.lease_until ? date(row.lease_until) : "No active lease"}</td>
      <td>{row.last_error_code ?? "No recorded error"}{row.last_error_code === "EMAIL_DELIVERY_UNCERTAIN" && <p>Manual sender mailbox review required. Do not resend automatically.</p>}
        {retryAllowed(row.state, row.last_error_code) && <details><summary>Retry failed job</summary><div className="ops-stack"><CommandForm path={`/admin/jobs/${row.id}/retry`} body={() => ({})} title="Retry failed job?" description={`Reset attempts and queue job ${row.id}. Correct the reported cause first. This does not run the worker immediately.`} label="Queue job retry" context={read.data} reload={read.reload} /></div></details>}
      </td>
    </tr>)}</Table>}</QueueState>
  </Panel>;
}
function EventsQueue() {
  const read = useQueue<FailedEvent>("/admin/events/failed");
  return <Panel title="Failed events" description="Correct the dispatch failure before resetting event attempts. The scheduler handles the next dispatch." action={<Refresh busy={read.loading} onClick={read.reload} />}>
    <QueueState read={read}>{data => <Table caption="Failed event dispatch" headers={["Event", "Entity", "Error", "Attempts", "Action"]}>{data.items.map(row => <tr key={row.event_id}>
      <td>{row.kind}<br />{row.event_id}<Diagnostics kind="event" id={row.event_id} /></td><td>{row.entity_id}</td><td>{row.error_code}</td><td>{row.attempts}</td><td>{row.attempts > 0 ? <details><summary>Retry dispatch</summary><div className="ops-stack"><CommandForm path={`/admin/events/${row.event_id}/retry`} body={() => ({})} title="Retry event dispatch?" description={`Reset failed event ${row.event_id} to pending after correcting the reported cause.`} label="Queue event retry" context={read.data} reload={read.reload} /></div></details> : "Retry requested. Waiting for dispatch."}</td>
    </tr>)}</Table>}</QueueState>
  </Panel>;
}
function NotificationsQueue() {
  const [state, setState] = useState("");
  const read = useQueue<Notification>(`/admin/notifications${state ? `?state=${state}` : ""}`);
  return <Panel title="Email records" description="Redacted notification records. Recorded or SMTP-accepted messages are not proof of delivery. Uncertain outcomes require manual mailbox review." action={<Refresh busy={read.loading} onClick={read.reload} />}>
    <div className="ops-toolbar"><Select label="Email status" value={state} onChange={async value => { if (await requestNavigation()) setState(value); }}><option value="">All statuses</option>{["pending", "recorded", "failed", "accepted", "uncertain"].map(value => <option key={value} value={value}>{value}</option>)}</Select></div>
    <QueueState read={read}>{data => <Table caption="Email processing records" headers={["Notification and event", "Recipient company", "Status", "Recorded", "Evidence and action"]}>{data.items.map(row => <tr key={row.id}>
      <td>{row.id}<br />Event: {row.event_id}<Diagnostics kind="notification" id={row.id} /></td><td>{row.recipient_company_id}</td><td><Status value={row.state} /></td><td>{row.recorded_at ? date(row.recorded_at) : "Not recorded"}</td>
      <td><p>{notificationLabel(row)}</p>{row.provider_reference && <p>Provider reference: {row.provider_reference}</p>}{row.last_error_code && <p>{row.last_error_code}</p>}
        {retryAllowed(row.state, row.last_error_code) && <details><summary>Retry failed email</summary><div className="ops-stack"><CommandForm path={`/admin/notifications/${row.id}/retry`} body={() => ({})} title="Retry failed notification?" description={`Queue notification ${row.id} again only after correcting its cause and checking the sender mailbox for duplicate risk.`} label="Queue email retry" context={read.data} reload={read.reload} /></div></details>}
      </td>
    </tr>)}</Table>}</QueueState>
  </Panel>;
}

function Diagnostics({ kind, id }: { kind: "job" | "event" | "notification"; id: string }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}><summary>View diagnostics</summary>{open && <DiagnosticRead kind={kind} id={id} />}</details>;
}
function DiagnosticRead({ kind, id }: { kind: "job" | "event" | "notification"; id: string }) {
  const [page, setPage] = useState(1);
  const path = kind === "job" ? `/admin/jobs/${id}` : kind === "event" ? `/admin/events/${id}` : `/admin/notifications/${id}?page=${page}&limit=10`;
  const read = useRead<{
    state?: string; attempts?: number; error_code?: string; processed_at?: string | null;
    document?: { id: string; order_id: string | null; state: string; version: number; filename: string } | null;
    deliveries?: Page<{ user_id: string; state: string; accepted_at: string | null }>;
  }>(path);
  return <div className="ops-stack"><ReadState {...read} retry={read.reload} />
    {!read.loading && !read.error && read.data && <>
      {read.data.state && <Status value={read.data.state} />}
      {kind === "event" && <p>Attempts: {read.data.attempts ?? "Not recorded"}<br />Error: {read.data.error_code ?? "None recorded"}<br />Processed: {read.data.processed_at ? date(read.data.processed_at) : "Not yet processed"}</p>}
      {read.data.document && <><p>{read.data.document.filename}<br />Version {read.data.document.version}. {read.data.document.state}.</p>
        {read.data.document.order_id ? <WorkspaceLink href={`/workspaces/admin/documents/${read.data.document.order_id}`}>Open order document controls</WorkspaceLink> : <p>This document belongs to a checkout without an order context.</p>}
      </>}
      {read.data.deliveries && <><p>Per-recipient SMTP acceptance, not delivery confirmation. Sending or uncertain outcomes require manual mailbox review.</p>
        {read.data.deliveries.items.length ? <ul>{read.data.deliveries.items.map(item => <li key={item.user_id}>{item.user_id}: {item.state}{item.accepted_at ? `, SMTP acceptance ${date(item.accepted_at)}` : ""}</li>)}</ul> : <p>No recipient acceptance records.</p>}
        <div className="ops-actions"><button className="button button-secondary" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous recipients</button><span>Page {page}</span><button className="button button-secondary" type="button" disabled={page * read.data.deliveries.limit >= read.data.deliveries.total} onClick={() => setPage(page + 1)}>Next recipients</button></div>
      </>}
    </>}
  </div>;
}
