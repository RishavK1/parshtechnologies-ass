"use client";

import { useEffect, useState } from "react";
import { api, date, downloadDocument, message } from "../workspace/api";
import type { Membership, Profile } from "../workspace/api";
import { Empty, Loading, Notice, Panel, Status, Table } from "../workspace/ui";
import { WorkspaceLink as Link } from "../workspace/navigation";

type Order = { id: string; state: string; created_at: string; funding?: string; po_ready?: boolean; invoice_ready?: boolean };
type Rfq = { id: string; state: string; current_version: number; deadline?: string };
type Checkout = { id: string; state: string; funding: string; expires_at: string };
type Document = { id: string; order_id: string | null; type: string; state: string; filename: string | null };
type Dashboard = {
  recent_orders?: Order[]; orders?: Order[]; open_rfqs?: Rfq[]; rfqs?: Rfq[];
  saved_lists?: { id: string; name: string }[]; pending_checkouts?: Checkout[];
  documents?: { items: Document[] }; metrics?: { gmv: string; commission: string; confirmed_orders: number };
  pending_verifications?: number; active_orders?: number; pending_documents?: number; payment_reconciliations?: number;
  failed_jobs?: number; failed_events?: number; email_delivery?: string;
};
const money = (value: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(value));

export function WorkspaceDashboard({ profile, company, admin }: { profile: Profile; company?: Membership; admin: boolean }) {
  const [data, setData] = useState<Dashboard | null>(null), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  const [downloadError, setDownloadError] = useState("");
  const [loadedAt, setLoadedAt] = useState(""), [recentError, setRecentError] = useState("");
  const [recentBusy, setRecentBusy] = useState(false);
  const member = company?.kind === "supplier" && company.role !== "owner";
  const base = `/workspaces/${admin ? "admin" : company?.company_id}`;
  useEffect(() => {
    if (member || (!company && !admin)) return;
    const controller = new AbortController();
    setData(null); setError("");
    const path = admin ? "/admin/dashboard" : `/${company!.kind}/dashboard?company_id=${company!.company_id}`;
    api<Dashboard>(path, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) { setData(result); setLoadedAt(new Date().toISOString()); } }).catch(err => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [admin, company?.company_id, company?.kind, member, revision]);
  const orders = data?.recent_orders ?? data?.orders ?? [], rfqs = data?.open_rfqs ?? data?.rfqs ?? [];
  const [recentAdmin, setRecentAdmin] = useState<Order[]>([]);
  useEffect(() => {
    if (!admin) return;
    const controller = new AbortController();
    setRecentAdmin([]); setRecentError(""); setRecentBusy(true);
    api<{ items: Order[] }>("/orders?limit=5", { signal: controller.signal }).then(result => { if (!controller.signal.aborted) setRecentAdmin(result.items); }).catch(err => { if (!controller.signal.aborted) setRecentError(message(err)); }).finally(() => { if (!controller.signal.aborted) setRecentBusy(false); });
    return () => controller.abort();
  }, [admin, revision]);
  const requests = <Panel title="Quotation requests" description="Recent requests that are still open, not a total inbox count." action={<Link className="text-button" href={`${base}/rfqs`}>Open inbox</Link>}>{rfqs.length ? <div className="p2-link-list">{rfqs.slice(0, 5).map(item => <Link href={`${base}/rfqs/${item.id}`} key={item.id}><span><strong>RFQ {item.id.slice(0, 8)}</strong><small>Version {item.current_version}{item.deadline ? `, due ${date(item.deadline)}` : ""}</small></span><Status value={item.state} /></Link>)}</div> : <Empty title="No open requests.">Your quotation conversations will appear here.</Empty>}</Panel>;
  return <div className="p2-stack">
    <div className="p2-dashboard-intro"><div><h2>{admin ? "Operational overview" : `Welcome back, ${profile.display_name.split(" ")[0]}.`}</h2><p>{admin ? "Business approvals, funding exceptions and background work needing review." : company?.kind === "supplier" ? "Keep your catalogue, quotation requests and orders moving." : "Find supplies, agree the terms and keep track of every order."}</p>{admin && loadedAt && <p>Loaded {new Date(loadedAt).toLocaleString("en-IN")}</p>}</div><Link className="button button-primary" href={admin ? `${base}/verifications` : member ? `${base}/business` : company?.kind === "supplier" ? `${base}/products/new` : `${base}/catalogue`}>{admin ? "Review businesses" : company?.kind === "supplier" ? member ? "View business details" : "Add product" : "Browse products"}</Link></div>
    {company && company.verification_status !== "approved" && <Notice title="Complete your business verification.">You can prepare your workspace now. Purchasing or publishing products requires approval. <Link href={`${base}/verification`}>View verification</Link></Notice>}
    {error && <Notice tone="error">{error} <button type="button" className="text-button" onClick={() => { setError(""); setRevision(value => value + 1); }}>Try again</button></Notice>}
    {!data && !member && !error ? <Loading /> : member ? <Panel title="Your supplier workspace"><Empty title="Work together, with the right access.">Catalogue, offers and commercial reporting are managed by owners. You can view your team’s permitted order and quotation-request information.</Empty><div className="p2-link-list"><Link href={`${base}/orders`}>View orders</Link><Link href={`${base}/rfqs`}>View quotation requests</Link></div></Panel> : data && <>
      {admin && <div className="metric-strip">{[["Pending verification", data?.pending_verifications, "verifications"], ["Active orders", data?.active_orders, "orders"], ["Pending documents", data?.pending_documents, "documents"], ["Payment exceptions", data?.payment_reconciliations, "reconciliation"]].map(([label, value, target]) => <Link key={String(label)} href={`${base}/${target}`}><span>{label}</span><strong>{value ?? "Unavailable"}</strong></Link>)}</div>}
      {admin && <Panel title="Background work" description="Failed jobs and event processing failures with at least three attempts." action={<Link className="text-button" href={`${base}/operations`}>Open operations</Link>}><div className="p2-link-list"><Link href={`${base}/operations`}><span>Failed jobs</span><strong>{data.failed_jobs ?? "Unavailable"}</strong></Link><Link href={`${base}/operations`}><span>Repeated event failures</span><strong>{data.failed_events ?? "Unavailable"}</strong></Link><Link href={`${base}/operations`}><span>Email delivery tracking</span><span>{data.email_delivery === "smtp_acceptance_tracked" ? "SMTP acceptance tracked, not inbox delivery" : data.email_delivery === "recorded_only" ? "Recorded only, no sending configured" : "Unavailable"}</span></Link></div></Panel>}
      {!admin && company?.kind === "supplier" && requests}
      {!admin && company?.kind === "supplier" && data?.metrics && <><div className="metric-strip p2-metrics-three"><div><span>Orders recorded</span><strong>{data.metrics.confirmed_orders}</strong></div><div><span>Merchandise value</span><strong>{money(data.metrics.gmv)}</strong></div><div><span>Commission recorded</span><strong>{money(data.metrics.commission)}</strong></div></div><p className="p2-muted">All-time recorded data. Merchandise value excludes cancelled orders, tax and delivery. No trend is inferred.</p></>}
      {!!data?.pending_checkouts?.length && <Panel title="Pending checkouts" description="Recent checkouts awaiting funding or reconciliation."><Table caption="Pending checkouts" headers={["Checkout", "State", "Funding", "Hold expires", "Action"]}>{data.pending_checkouts.map(item => <tr key={item.id}><td>{item.id.slice(0, 8)}</td><td><Status value={item.state} /></td><td>{item.funding.replaceAll("_", " ")}</td><td>{new Date(item.expires_at).toLocaleString("en-IN")}</td><td><Link className="button button-secondary" href={`${base}/checkouts/${item.id}`}>Review checkout</Link></td></tr>)}</Table></Panel>}
      <div className="p2-dashboard-grid"><Panel title={admin ? "Recent platform orders" : "Recent orders"} description="Recent records only, not a total order count." action={<Link className="text-button" href={`${base}/orders`}>All orders</Link>}>
        {admin && recentBusy ? <Loading /> : recentError && admin ? <Notice tone="error">{recentError} <button className="text-button" type="button" onClick={() => setRevision(value => value + 1)}>Try again</button></Notice> : (admin ? recentAdmin : orders).length ? <Table caption="Recent orders" headers={["Order", "Status", "Created", ...(!admin && company?.kind === "supplier" ? ["Purchase order", "Invoice"] : []), "Action"]}>{(admin ? recentAdmin : orders).map(item => <tr key={item.id}><td className="reference-id">{item.id.slice(0, 8)}</td><td><Status value={item.state} /></td><td>{date(item.created_at)}</td>{!admin && company?.kind === "supplier" && <><td>{item.po_ready ? "Ready" : "Not ready"}</td><td>{item.invoice_ready ? "Ready" : "Not ready"}</td></>}<td><Link className="text-button" href={`${base}/orders/${item.id}`}>View order</Link></td></tr>)}</Table> : <Empty title="No recent orders.">Confirmed purchases will appear here with their current fulfilment status.</Empty>}
      </Panel>{!admin && company?.kind === "buyer" && requests}</div>
      {!!data?.saved_lists?.length && <Panel title="Your saved lists" action={<Link className="text-button" href={`${base}/saved-lists`}>Manage lists</Link>}><div className="p2-link-list">{data.saved_lists.map(list => <Link key={list.id} href={`${base}/saved-lists/${list.id}`}><span>{list.name}</span><span>View list</span></Link>)}</div></Panel>}
      {!!data?.documents?.items.length && <Panel title="Document readiness" description="Downloads are reauthorised and only available once generated.">{downloadError && <Notice tone="error">{downloadError}</Notice>}<Table caption="Recent documents" headers={["Document", "Order", "Status", "Action"]}>{data.documents.items.map(item => <tr key={item.id}><td>{item.type.replaceAll("_", " ")}</td><td>{item.order_id ? <Link href={`${base}/orders/${item.order_id}`}>{item.order_id.slice(0, 8)}</Link> : "Checkout document"}</td><td><Status value={item.state} /></td><td>{item.state === "generated" ? <button type="button" className="text-button" onClick={async () => { try { await downloadDocument(item.id, item.filename ?? `${item.type}.pdf`); } catch (err) { setDownloadError(message(err)); } }}>Download</button> : "Not ready"}</td></tr>)}</Table></Panel>}
      {(admin || company?.kind === "supplier") && <Panel title={admin ? "Commercial management" : "Supplier tools"}><div className="p2-link-list"><Link href={`${base}/reports`}><span><strong>Reports</strong><small>Date-scoped merchandise value, commission and fulfilment by unit</small></span><span>View reports</span></Link><Link href={`${base}/settlements`}><span><strong>Settlements</strong><small>Review payable records and evidence. No live payout.</small></span><span>View ledger</span></Link>{admin ? <><Link href={`${base}/categories`}><span>Category rules and configuration</span><span>Manage categories</span></Link><Link href={`${base}/disputes`}><span>Order disputes and refund records</span><span>Review disputes</span></Link></> : <Link href={`${base}/imports`}><span><strong>Bulk catalogue imports</strong><small>Validate CSV changes before applying them</small></span><span>Open imports</span></Link>}</div></Panel>}
    </>}
  </div>;
}
