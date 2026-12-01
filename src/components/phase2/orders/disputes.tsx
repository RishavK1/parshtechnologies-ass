"use client";

import { useState } from "react";
import { date } from "../../workspace/api";
import type { Membership, Page, Profile } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { ActionForm, Empty, Notice, Panel, Status, Table } from "../../workspace/ui";
import type { Dispute, DisputeDetail, Order } from "./model";
import { Pagination, ReadState, TextArea, text, useCommand, useRead } from "./shared";

export function OrderDisputes({ orderId, base, disabled = false }: { orderId: string; base: string; disabled?: boolean }) {
  const [page, setPage] = useState(1);
  const read = useRead<Page<Dispute>>(`/orders/${orderId}/disputes?page=${page}&limit=10`);
  const command = useCommand();
  return <Panel title="Disputes" description="Record an order issue and discuss it with the other party and administrators.">
    <div className="p2-stack"><ReadState {...read} retry={read.reload} />
      {read.data && (read.data.items.length ? <><Table caption="Order disputes" headers={["Issue", "Status", "Opened", "Action"]}>{read.data.items.map(dispute => <tr key={dispute.id}><td>{dispute.reason}</td><td><Status value={dispute.state} /></td><td>{date(dispute.created_at)}</td><td><WorkspaceLink href={`${base}/disputes/${dispute.id}`}>View discussion</WorkspaceLink></td></tr>)}</Table><Pagination page={page} totalPages={Math.ceil(read.data.total / read.data.limit)} onChange={setPage} /></> : <Empty title="No disputes for this order">If something is wrong, describe the issue below.</Empty>)}
      <div className="p2-form-rail"><ActionForm submit="Open dispute" disabled={disabled || read.loading || !!read.error} successMessage="Dispute opened." onSave={async (data, form) => {
        await command(`/orders/${orderId}/disputes`, { reason: text(data, "reason", 3, 3000) }); form.reset(); setPage(1); read.reload();
      }}><TextArea label="What went wrong?" name="reason" minLength={3} maxLength={3000} hint="Include the affected items and the outcome you are requesting. Do not include payment credentials." /></ActionForm></div>
    </div>
  </Panel>;
}

export function DisputeScreen({ id, base, profile, company }: { id: string; base: string; profile: Profile; company?: Membership }) {
  const read = useRead<DisputeDetail>(`/disputes/${id}`);
  const order = useRead<Order>(company && read.data ? `/orders/${read.data.order_id}` : null);
  const command = useCommand();
  const inWorkspace = !company || (!!order.data && (order.data.buyer_id === company.company_id || order.data.supplier_id === company.company_id));
  const disabled = read.loading || !!read.error || order.loading || !!order.error;
  return <div className="p2-stack"><ReadState {...read} retry={read.reload} />
    {company && <ReadState {...order} retry={order.reload} />}
    {company && order.data && !inWorkspace ? <Notice tone="error">This dispute is not part of this workspace. Open it from the correct business.</Notice> : inWorkspace && read.data && <>
      <div className="p2-actions"><WorkspaceLink href={`${base}/orders/${read.data.order_id}`}>Back to order</WorkspaceLink><Status value={read.data.state} /><button className="button button-secondary" type="button" disabled={read.loading} onClick={read.reload}>Refresh discussion</button></div>
      <Panel title="Order dispute" description={`Opened ${date(read.data.created_at)}`}><p className="p2-preserve">{read.data.reason}</p>{read.data.resolution && <Notice title="Resolution recorded">{read.data.resolution}</Notice>}</Panel>
      <Panel title="Discussion" description="Showing up to 100 recorded messages, in chronological order.">
        <div className="p2-stack">{read.data.messages.length ? <ol className="p2-thread">{read.data.messages.map(item => <li key={item.id}><p><strong>{item.actor_id === profile.id ? "You" : "Participant"}</strong> <time dateTime={item.created_at}>{date(item.created_at)} {new Date(item.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</time></p><p className="p2-preserve">{item.message}</p></li>)}</ol> : <Empty title="No messages yet">Messages added here become part of the dispute record.</Empty>}
          {read.data.state === "open" ? <div className="p2-form-rail"><ActionForm submit="Send message" disabled={disabled} successMessage="Message sent." onSave={async (data, form) => { await command(`/disputes/${id}/messages`, { message: text(data, "message") }); form.reset(); read.reload(); }}><TextArea name="message" label="Message" maxLength={5000} hint="If sending fails, refresh the discussion before resending. The message may already have been recorded." /></ActionForm></div> : <p>This discussion is closed. Its history remains available.</p>}
        </div>
      </Panel>
      {!company && profile.is_admin && read.data.state === "open" && <Panel title="Resolve dispute" description="Record a decision only after reviewing the order and discussion. This does not perform a refund or transfer."><div className="p2-form-rail"><ActionForm submit="Record resolution" disabled={disabled} successMessage="Resolution recorded." onSave={async data => { await command(`/admin/disputes/${id}/resolve`, { resolution: text(data, "resolution", 3, 3000) }); read.reload(); }}><TextArea label="Decision and supporting evidence" name="resolution" minLength={3} maxLength={3000} /><label className="p2-check"><input type="checkbox" required />I have reviewed the order and the discussion.</label></ActionForm></div></Panel>}
    </>}
  </div>;
}

export function DisputeIndex({ company, base, admin }: { company?: Membership; base: string; admin: boolean }) {
  const [page, setPage] = useState(1);
  const filters = new URLSearchParams({ page: String(page), limit: "20" });
  if (company) filters.set(company.kind === "buyer" ? "buyer_id" : "supplier_id", company.company_id);
  const orders = useRead<Page<Order>>(`/orders?${filters}`);
  return <Panel title="Find an order dispute" description={admin ? "Open an order to review its scoped disputes. A global dispute inbox is not available in this phase." : "Disputes belong to an order. Open an order to view its issues or start a discussion."}>
    <div className="p2-stack"><ReadState {...orders} retry={orders.reload} />
      {orders.data && !orders.loading && (orders.data.items.length ? <><Table caption="Orders with dispute access" headers={["Order", "Buyer", "Supplier", "Status", "Action"]}>{orders.data.items.map(order => <tr key={order.id}><td>{order.id}</td><td>{order.snapshot.buyer_business?.name ?? "Not recorded"}</td><td>{order.snapshot.supplier_business?.name ?? "Not recorded"}</td><td><Status value={order.state} /></td><td><WorkspaceLink href={`${base}/orders/${order.id}#order-disputes`}>View order disputes</WorkspaceLink></td></tr>)}</Table><Pagination page={page} totalPages={Math.ceil(orders.data.total / orders.data.limit)} onChange={setPage} /></> : <Empty title="No orders yet">Disputes become available after an order is created.</Empty>)}
    </div>
  </Panel>;
}
