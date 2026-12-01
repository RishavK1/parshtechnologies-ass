"use client";

import { useState } from "react";
import { date } from "../../workspace/api";
import type { Company, Page } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { ActionForm, Empty, Field, Notice, Panel, Status, Table } from "../../workspace/ui";
import { exactMoney, fundingAmount, money, words } from "./model";
import type { Funding } from "./model";
import { Pagination, ReadState, Select, TextArea, text, useCommand, useRead } from "./shared";

type FundingSummary = {
  id: string; buyer_id: string; supplier_id: string; state: string; funding: Funding;
  total: string; currency: string; transfer_reference: string | null; expires_at: string;
  created_at: string; order_id: string | null; payment_state: string | null;
};
type Evidence = { approved_by: string; amount: string; evidence: string; created_at: string };
type FundingDetail = FundingSummary & {
  payment: { id: string; state: string; amount: string; currency: string; created_at: string } | null;
  credit_approval: Evidence | null; bank_confirmation: Evidence | null;
  reconciliations: { id: string; state: string }[];
};

export function FundingScreen({ id, base }: { id?: string; base: string }) {
  return id ? <FundingReview key={id} id={id} base={base} /> : <FundingQueue base={base} />;
}

function FundingQueue({ base }: { base: string }) {
  const [page, setPage] = useState(1), [state, setState] = useState("pending"), [funding, setFunding] = useState("");
  const query = new URLSearchParams({ page: String(page), limit: "20" });
  if (state) query.set("state", state);
  if (funding) query.set("funding", funding);
  const read = useRead<Page<FundingSummary>>(`/admin/checkouts?${query}`);
  return <Panel title="Funding review" description="Review bank references or full-value credit approval. Gateway payments run in Test Mode. No live bank transfer, refund or payout is performed.">
    <div className="p2-stack"><div className="p2-order-toolbar p2-funding-toolbar" role="group" aria-label="Funding filters"><Select label="Checkout status" value={state} onChange={value => { setState(value); setPage(1); }}><option value="">All statuses</option>{["pending", "expired", "cancelled", "confirmed", "reconciliation"].map(value => <option key={value} value={value}>{words(value)}</option>)}</Select><Select label="Funding type" value={funding} onChange={value => { setFunding(value); setPage(1); }}><option value="">All funding types</option>{["none", "gateway", "bank_transfer", "credit", "no_payment_required"].map(value => <option key={value} value={value}>{words(value)}</option>)}</Select>{(state || funding) && <button className="button button-secondary" type="button" onClick={() => { setState(""); setFunding(""); setPage(1); }}>Clear filters</button>}</div>
      <ReadState {...read} retry={read.reload} />
      {read.data && !read.loading && (read.data.items.length ? <><Table caption="Checkout funding queue" headers={["Checkout", "Accepted amount", "Status", "Funding", "Bank reference", "Gateway status", "Action"]}>{read.data.items.map(row => <tr key={row.id}><td>{row.id}<br />{date(row.created_at)}</td><td>{money(row.total)}</td><td><Status value={row.state} /></td><td>{words(row.funding)}</td><td>{row.transfer_reference ?? "Not supplied"}</td><td>{row.payment_state ? words(row.payment_state) : "No attempt"}</td><td><WorkspaceLink href={`${base}/funding/${row.id}`}>Review funding</WorkspaceLink></td></tr>)}</Table><Pagination page={page} totalPages={Math.ceil(read.data.total / read.data.limit)} onChange={setPage} /></> : <Empty title="No checkouts match these filters">Change the status or funding filter to review other checkouts.</Empty>)}
    </div>
  </Panel>;
}

function FundingReview({ id, base }: { id: string; base: string }) {
  const read = useRead<FundingDetail>(`/admin/checkouts/${id}`);
  const buyer = useRead<Company>(read.data ? `/companies/${read.data.buyer_id}` : null);
  const supplier = useRead<Company>(read.data ? `/companies/${read.data.supplier_id}` : null);
  const command = useCommand();
  const [result, setResult] = useState("");
  const [operation, setOperation] = useState("bank");
  const [reviewed, setReviewed] = useState(false);
  const row = read.data;
  const gatewayBlocked = !!row?.payment && row.payment.state !== "failed";
  const openReconciliation = row?.reconciliations.some(item => item.state === "open");
  const canBank = !!row?.transfer_reference && ["pending", "expired", "cancelled"].includes(row.state);
  const canCredit = row?.state === "pending" && new Date(row.expires_at).getTime() > Date.now();
  const eligible = row && Number(row.total) > 0 && !gatewayBlocked && !openReconciliation && !row.order_id &&
    (operation === "bank" ? canBank : canCredit);
  return <div className="p2-stack"><WorkspaceLink href={`${base}/funding`}>Back to funding review</WorkspaceLink><ReadState {...read} retry={read.reload} />
    {row && <>
      <Panel title="Checkout funding" action={<button type="button" className="button button-secondary" disabled={read.loading} onClick={read.reload}>Refresh status</button>}>
        <div className="p2-stack"><Notice title="Test Mode">Bank confirmation and credit approval record demo funding. They do not move money. Expired or cancelled transfers can require manual reconciliation instead of creating an order.</Notice>
          <dl className="p2-summary"><div><dt>Checkout</dt><dd>{row.id}</dd></div><div><dt>Buyer</dt><dd>{buyer.data?.name ?? row.buyer_id}{buyer.error && <span> (name unavailable)</span>}</dd></div><div><dt>Supplier</dt><dd>{supplier.data?.name ?? row.supplier_id}{supplier.error && <span> (name unavailable)</span>}</dd></div><div><dt>Accepted amount</dt><dd><strong>{money(row.total)}</strong></dd></div><div><dt>Checkout status</dt><dd><Status value={row.state} /></dd></div><div><dt>Funding</dt><dd>{words(row.funding)}</dd></div><div><dt>Bank reference</dt><dd>{row.transfer_reference ?? "Not supplied"}</dd></div><div><dt>Hold expires</dt><dd>{date(row.expires_at)} {new Date(row.expires_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</dd></div><div><dt>Gateway status</dt><dd>{row.payment ? words(row.payment.state) : "No attempt"}</dd></div></dl>
          {row.order_id && <WorkspaceLink href={`${base}/orders/${row.order_id}`}>View confirmed order</WorkspaceLink>}
          {gatewayBlocked && <Notice>Resolve the existing gateway attempt before confirming bank funding or credit.</Notice>}
          {openReconciliation && <Notice>An open payment discrepancy requires manual reconciliation. Do not approve another funding route.</Notice>}
          {row.state === "reconciliation" && <Notice>This checkout needs manual payment reconciliation. No refund or transfer is performed here.</Notice>}
          {result && <Notice tone="success">{result}</Notice>}
        </div>
      </Panel>
      {(row.bank_confirmation || row.credit_approval) && <Panel title="Recorded funding evidence"><dl className="p2-summary">{[["Bank confirmation", row.bank_confirmation], ["Credit approval", row.credit_approval]].map(([label, evidence]) => {
        if (!evidence || typeof evidence === "string") return null;
        return <div key={String(label)}><dt>{String(label)}</dt><dd>{money(evidence.amount)}<br />{date(evidence.created_at)}<p className="p2-preserve">{evidence.evidence}</p>Approved by {evidence.approved_by}</dd></div>;
      })}</dl></Panel>}
      {!row.order_id && row.funding === "none" && <Panel title="Record funding decision" description="Review the accepted amount, gateway status and bank reference before proceeding.">
        <div className="p2-form-rail"><ActionForm submit={operation === "bank" ? "Confirm demo bank transfer" : "Approve full-value credit"} disabled={!eligible || read.loading || !!read.error} successMessage="Decision recorded. Review the refreshed authoritative checkout status." onSave={async data => {
          const amount = text(data, "amount");
          if (!fundingAmount(amount) || !exactMoney(amount, row.total)) throw new Error("Enter the exact full accepted amount, with up to 10 whole digits, at most two decimal places and no leading zeros.");
          const response = await command<{ state?: string; order_id?: string; id?: string }>(`/admin/checkouts/${id}/${operation === "bank" ? "confirm-bank-transfer" : "credit-approval"}`, { amount, evidence: text(data, "evidence", 3, 2000) });
          setResult(response.state === "reconciliation" ? "Funding recorded for reconciliation. No new order or refund is implied." : response.state === "expired" ? "The checkout expired. Credit approval was not completed." : "Funding decision recorded. Review the refreshed checkout state.");
          read.reload();
        }}>
          <Select label="Funding decision" value={operation} onChange={value => { setOperation(value); setReviewed(false); }}><option value="bank">Confirm bank transfer</option><option value="credit">Approve full-value credit</option></Select>
          {!eligible && <Notice>{operation === "bank" && !canBank ? "Bank confirmation requires an unconfirmed transfer reference and a pending, expired or cancelled checkout." : operation === "credit" && !canCredit ? "Credit approval requires a live pending checkout." : Number(row.total) === 0 ? "Zero-total orders use the buyer no-payment confirmation." : "Funding approval is blocked. Review the status above."}</Notice>}
          <Field name="amount" label="Confirmed amount (INR)" defaultValue={row.total} inputMode="decimal" maxLength={13} pattern="(0|[1-9][0-9]{0,9})([.][0-9]{1,2})?" required hint={`Full accepted amount: ${money(row.total)}. Partial funding is not supported.`} />
          <TextArea label="Evidence and review notes" name="evidence" minLength={3} maxLength={2000} hint="Record the supporting evidence. Do not enter passwords, card numbers or bank credentials." />
          <label className="p2-check"><input type="checkbox" required checked={reviewed} onChange={event => setReviewed(event.target.checked)} />I have checked the amount, reference and existing payment state.</label>
        </ActionForm></div>
      </Panel>}
    </>}
  </div>;
}
