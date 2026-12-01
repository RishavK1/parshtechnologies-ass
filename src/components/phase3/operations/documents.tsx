"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { date, message } from "../../workspace/api";
import type { Page } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { requestNavigation } from "../../workspace/guard";
import { Empty, Field, Notice, Panel, Status, Table } from "../../workspace/ui";
import type { Order, OrderDetail, OrderDocument } from "../../phase2/orders/model";
import { documentEligible, words } from "../../phase2/orders/model";
import { Pagination, ReadState, TextArea, text, useRead } from "../../phase2/orders/shared";
import { revisionAllowed } from "./model";
import { CommandForm, downloadOperationsFile, Refresh } from "./shared";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function DocumentsScreen({ initialOrderId }: { initialOrderId?: string }) {
  const [orderId, setOrderId] = useState(initialOrderId && uuid.test(initialOrderId) ? initialOrderId : "");
  const [error, setError] = useState("");
  async function openOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = String(new FormData(event.currentTarget).get("order_id") ?? "").trim();
    if (!uuid.test(id)) { setError("Enter a valid order ID from the order or dispute record."); return; }
    if (id !== orderId && !await requestNavigation()) return;
    setError(""); setOrderId(id);
  }
  return <div className="ops-stack"><Panel title="Document operations" description="Choose an order to download its documents, retry a failed PDF or request a corrected version.">
    {!orderId ? <RecentDocumentOrders /> : <details><summary>Choose another order</summary><div className="ops-stack"><RecentDocumentOrders /></div></details>}
    <details><summary>Find by order ID</summary><form className="ops-toolbar" onSubmit={openOrder}><Field label="Order ID" name="order_id" required defaultValue={orderId} maxLength={36} autoComplete="off" /><button type="submit" className="button button-secondary">Open order documents</button></form></details>
    {error && <Notice tone="error">{error}</Notice>}
  </Panel>{orderId && <OrderDocumentControls key={orderId} orderId={orderId} />}</div>;
}
function RecentDocumentOrders() {
  const [page, setPage] = useState(1);
  const read = useRead<Page<Order>>(`/orders?page=${page}&limit=10`);
  useEffect(() => {
    if (read.data && !read.loading && !read.error) {
      const last = Math.max(1, Math.ceil(read.data.total / read.data.limit));
      if (page > last) setPage(last);
    }
  }, [read.data, read.loading, read.error, page]);
  return <div className="ops-stack">
    <ReadState {...read} retry={read.reload} />
    {!read.loading && !read.error && read.data && (read.data.items.length ? <>
      <Table caption="Recent orders with document access" headers={["Order", "Placed", "Status", "Action"]}>{read.data.items.map(order => <tr key={order.id}>
        <td><WorkspaceLink href={`/workspaces/admin/orders/${order.id}`}>{order.id}</WorkspaceLink><p>{order.snapshot.buyer_business?.name ?? "Buyer not recorded"}<br />{order.snapshot.supplier_business?.name ?? "Supplier not recorded"}</p></td>
        <td>{date(order.created_at)}</td><td><Status value={order.state} /></td><td><WorkspaceLink className="button button-secondary" href={`/workspaces/admin/documents/${order.id}`}>Open documents</WorkspaceLink></td>
      </tr>)}</Table>
      <Pagination page={page} totalPages={Math.ceil(read.data.total / read.data.limit)} onChange={setPage} />
    </> : <Empty title="No orders yet">Order documents become available after an order is created.</Empty>)}
  </div>;
}
function OrderDocumentControls({ orderId }: { orderId: string }) {
  const order = useRead<OrderDetail>(`/orders/${orderId}`);
  const read = useRead<OrderDocument[]>(`/orders/${orderId}/documents`);
  const [error, setError] = useState(""), [downloading, setDownloading] = useState("");
  const disabled = read.loading || !!read.error || order.loading || !!order.error;
  const reload = () => { read.reload(); order.reload(); };
  async function download(doc: OrderDocument) {
    setError(""); setDownloading(doc.id);
    try { await downloadOperationsFile(`/documents/${doc.id}/download`, doc.filename); }
    catch (error) { setError(message(error)); read.reload(); }
    finally { setDownloading(""); }
  }
  return <Panel title="Order documents" description={`Order ${orderId}`} action={<Refresh busy={read.loading || order.loading} onClick={reload} />}>
    <WorkspaceLink href={`/workspaces/admin/orders/${orderId}`}>Review order and frozen terms</WorkspaceLink>
    <ReadState loading={order.loading || read.loading} error={[order.error, read.error].filter(Boolean).join(" ")} retry={reload} />
    {error && <Notice tone="error">{error}</Notice>}
    {!disabled && order.data && read.data && (read.data.length ? <Table caption="Order document versions" headers={["Document", "Number and version", "Status", "Actions"]}>{read.data.map(doc => <tr key={doc.id}>
      <td>{words(doc.type)}<br />{doc.filename}<br />{doc.id}</td><td>{doc.series_number ?? "Not recorded"}<br />Version {doc.version}</td><td><Status value={doc.state} />{doc.error_code && <p>{doc.error_code}</p>}</td>
      <td><div className="ops-stack">
        {["generated", "superseded"].includes(doc.state) && <button type="button" className="button button-secondary" disabled={!!downloading} onClick={() => void download(doc)}>{downloading === doc.id ? "Downloading…" : "Download PDF"}</button>}
        {doc.state === "pending" && <p>Queued or processing. Refresh to check readiness.</p>}
        {doc.state === "failed" && <details><summary>Retry generation</summary><div className="ops-stack"><CommandForm path={`/admin/documents/${doc.id}/retry`} body={() => ({})} title="Retry document generation?" description={`Queue document ${doc.id} again with the same identity, number and version. Correct the failure cause first.`} label="Queue document retry" context={read.data} reload={reload} /></div></details>}
        {revisionAllowed(doc, read.data!) && documentEligible(doc.type, order.data!.state, order.data!.funding) && <details><summary>Request correction</summary><div className="ops-stack">
          <CommandForm path={`/admin/documents/${doc.id}/revisions`} body={data => ({ reason: text(data, "reason", 3, 1000) })} title="Create corrected version?" description={`Request a new version of ${words(doc.type).toLowerCase()} for order ${orderId}. This keeps frozen order terms and the existing number. The earlier PDF remains in history.`} label="Request corrected version" context={read.data} reload={reload}>
            <TextArea label="Correction reason" name="reason" minLength={3} maxLength={1000} hint="Explain the correction. This does not edit accepted order terms or create a new invoice number." />
          </CommandForm>
        </div></details>}
        {doc.state === "superseded" && <p>Historical version. Revise only the latest generated version.</p>}
      </div></td>
    </tr>)}</Table> : <Empty title="No documents for this order">Open the order to request an eligible first document.</Empty>)}
  </Panel>;
}
