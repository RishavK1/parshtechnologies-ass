"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api, type Membership } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { ActionForm, Empty, Notice, Panel, Table } from "../../workspace/ui";
import { cleanLines, Configuration, Paged, ReadState, root, TermsSummary, time, useCommand, useRead, type Line, type Terms } from "./shared";

export function QuotationScreens({ company, segments }: { company: Membership; segments: string[] }) {
  if (segments[0] && segments[0] !== "new") return <QuotationDetail key={segments[0]} company={company} id={segments[0]} />;
  return <div className="p2-stack">
    {company.kind === "buyer" && <CartQuotation company={company} />}
    <Panel title="Frozen quotations" description="Each quotation contains one supplier’s exact configured quantities, tax and delivery terms.">
      <Paged<Terms> path={`/direct-quotations?company_id=${company.company_id}`} empty={<Empty title="No frozen quotations yet">A buyer owner or designated approver can create quotations from the current cart.</Empty>}>{items => <Table caption="Frozen direct quotations" headers={["Supplier", "Expiry", "Total", "Action"]}>{items.map(row => <tr key={row.id}><td>{row.snapshot.supplier_business?.name ?? "Supplier quotation"}</td><td>{time(row.expires_at)}</td><td>{row.snapshot.total} INR</td><td><div className="p2-actions"><WorkspaceLink href={`${root(company)}/quotations/${row.id}`}>Review exact terms</WorkspaceLink>{company.kind === "buyer" && (row.checkout_id ? <WorkspaceLink href={`${root(company)}/checkouts/${row.checkout_id}`}>Open saved checkout</WorkspaceLink> : row.acceptance_id ? <WorkspaceLink href={`${root(company)}/checkouts/new/${row.acceptance_id}`}>Continue accepted quotation</WorkspaceLink> : null)}</div></td></tr>)}</Table>}</Paged>
    </Panel>
  </div>;
}
function CartQuotation({ company }: { company: Membership }) {
  const command = useCommand();
  const cart = useRead<{ items: Line[] }>(`/cart?company_id=${company.company_id}`);
  const [quotations, setQuotations] = useState<Terms[]>([]);
  return <Panel title="Create quotations from your cart" description="Freeze current prices first. Review and explicitly accept each supplier quotation separately before checkout." action={<WorkspaceLink href={`${root(company)}/cart`}>Edit cart</WorkspaceLink>}>
    {!cart.data || cart.error ? <ReadState error={cart.error} retry={cart.reload} /> : !cart.data.items.length ? <Empty title="Your cart is empty" action={<WorkspaceLink href={`${root(company)}/catalogue`}>Browse products</WorkspaceLink>}>Add configured products to create a quotation.</Empty> : <>
      <Table caption="Cart lines to quote" headers={["Product", "Quantity", "Configuration"]}>{cart.data.items.map((line, i) => <tr key={i}><td>{line.name ?? `Cart product ${i + 1}`}<small className="field-hint">{line.product_id}</small></td><td>{line.quantity}</td><td><Configuration value={line.configuration} /></td></tr>)}</Table>
      <ActionForm submit="Create supplier quotations" disabled={company.verification_status !== "approved" || quotations.length > 0} successMessage="Quotations created. Open each one to review its frozen terms." onSave={async () => {
        const validation = await api<{ valid: boolean }>("/cart/validate", { method: "POST", body: { buyer_id: company.company_id } });
        if (!validation.valid) throw new Error("Some cart lines are unavailable or invalid. Return to the cart, revalidate and correct those lines.");
        const result = await command<{ quotations: Terms[] }>("/direct-quotations", { buyer_id: company.company_id, items: cleanLines(cart.data!.items) });
        setQuotations(result.quotations);
      }}><Notice>Prices and stock are revalidated on the server. Creating a quotation does not accept terms, reserve stock or collect payment. The business owner or designated approver must perform this action.</Notice>{company.verification_status !== "approved" && <Notice>Business verification must be approved before creating commercial quotations.</Notice>}</ActionForm>
    </>}
    {!!quotations.length && <ul className="evidence-files">{quotations.map((quotation, i) => <li key={quotation.id}><span>{quotation.snapshot.supplier_business?.name ?? `Supplier quotation ${i + 1}`}</span><WorkspaceLink href={`${root(company)}/quotations/${quotation.id}`}>Review quotation</WorkspaceLink></li>)}</ul>}
  </Panel>;
}
function QuotationDetail({ company, id }: { company: Membership; id: string }) {
  const quotation = useRead<Terms>(`/direct-quotations/${encodeURIComponent(id)}`), command = useCommand(), router = useRouter();
  if (!quotation.data || quotation.error) return <ReadState error={quotation.error} retry={quotation.reload} />;
  const row = quotation.data;
  if (![row.buyer_id, row.supplier_id].includes(company.company_id)) return <Notice tone="error">This quotation belongs to a different workspace.</Notice>;
  const buyer = company.company_id === row.buyer_id;
  return <Panel title="Review frozen quotation" description={`Quotation reference ${row.id}`}>
    <p>Terms expire {time(row.expires_at)}. Checkout must start before expiry.</p>
    <TermsSummary snapshot={row.snapshot} />
    {buyer && <ActionForm submit="Accept quotation and choose delivery address" disabled={company.verification_status !== "approved"} successMessage="Exact quotation accepted." onSave={async form => {
      if (form.get("accept") !== "on") throw new Error("Confirm that you have reviewed the frozen terms.");
      const acceptance = await command<{ id: string }>(`/direct-quotations/${row.id}/accept`);
      router.push(`${root(company)}/checkouts/new/${acceptance.id}`);
    }}><label className="checkbox-field"><input type="checkbox" name="accept" required />I accept this exact supplier quotation, including configuration, quantities, tax and delivery charges.</label><p className="field-hint">Only a verified buyer owner or designated purchase approver may accept. Acceptance does not take payment. The server checks your authority and whether terms have expired.</p></ActionForm>}
    {!buyer && <Notice>This quotation is read-only for the supplier. Buyer acceptance and funding are separate steps.</Notice>}
  </Panel>;
}
