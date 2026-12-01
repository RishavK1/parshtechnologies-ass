"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, downloadDocument, message, type Address, type Membership, type Page, type Profile } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { ActionForm, Confirmation, Empty, Field, Notice, Panel, Status, Table } from "../../workspace/ui";
import { Pagination } from "../../workspace/business-settings";
import { Paged, ReadState, root, Select, TermsSummary, text, time, useCommand, useRead, type Snapshot } from "./shared";
import { canOpenGateway, isRazorpayTestIntent } from "./payment-safety";
import { Icon } from "../../home/icons";

type Payment = { id: string; state: string; amount: string; currency: string };
type Checkout = {
  id: string; buyer_id: string; supplier_id: string; acceptance_id: string; snapshot: Snapshot; state: string;
  funding: string; expires_at: string; order_reference?: string; order_id?: string | null;
  payment_state?: string | null; payment?: Payment | null; transfer_reference?: string | null; address_snapshot: Address;
};
type Acceptance = { id: string; buyer_id: string; supplier_id: string; snapshot: Snapshot; expires_at: string; checkout_id?: string | null; offer_id?: string | null; quotation_id?: string | null };
type Proforma = { id: string; state: string; filename: string };
type PaymentIntent = { payment_attempt_id?: string; provider_order_id?: string; amount?: string; currency?: string; key_id?: string; mode?: string; state?: string };
type Callback = { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };
type RazorpayOptions = { key: string; order_id: string; name: string; description: string; handler: (response: Callback) => void; modal: { ondismiss: () => void }; prefill?: { name: string } };
type RazorpayInstance = { open: () => void; on: (event: "payment.failed", callback: () => void) => void };
type RazorpayConstructor = new (options: RazorpayOptions) => RazorpayInstance;
declare global { interface Window { Razorpay?: RazorpayConstructor } }

/** Never loads a script on mount. The single trusted URL is requested only by the test-payment click. */
let razorpayScript: Promise<RazorpayConstructor> | null = null;
export function loadTestCheckout(): Promise<RazorpayConstructor> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (razorpayScript) return razorpayScript;
  razorpayScript = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => window.Razorpay ? resolve(window.Razorpay) : reject(new Error("The test payment window could not be loaded. Refresh checkout state before trying again."));
    script.onerror = () => { script.remove(); razorpayScript = null; reject(new Error("The test payment script could not load. Your checkout remains saved.")); };
    document.head.appendChild(script);
  });
  return razorpayScript;
}

export function CheckoutScreens({ company, profile, segments }: { company: Membership; profile: Profile; segments: string[] }) {
  if (segments[0] === "new") return company.kind === "buyer" && segments[1] ? <CreateCheckout company={company} acceptanceId={segments[1]} /> : <Notice>Accept a supplier quotation or current RFQ offer before creating a checkout.</Notice>;
  if (segments[0]) return <CheckoutDetail key={segments[0]} company={company} profile={profile} id={segments[0]} />;
  return <Panel title="Checkouts" description="Track stock holds, pending payment verification and confirmed supplier orders.">
    <Paged<Checkout> path={`/checkouts?company_id=${company.company_id}`} empty={<Empty title="No checkouts yet" action={company.kind === "buyer" ? <WorkspaceLink href={`${root(company)}/quotations`}>Review quotations</WorkspaceLink> : undefined}>A verified buyer owner or approver must accept exact terms and choose a delivery address first.</Empty>}>{items => <Table caption="Supplier checkouts" headers={["Reference", "State", "Funding", "Hold expiry", "Action"]}>{items.map(row => <tr key={row.id}><td>{row.order_reference ?? row.id}</td><td><Status value={row.state} /></td><td>{row.payment_state ? `Gateway ${row.payment_state}` : row.funding.replaceAll("_", " ")}</td><td>{time(row.expires_at)}</td><td><WorkspaceLink href={`${root(company)}/checkouts/${row.id}`}>Open checkout</WorkspaceLink></td></tr>)}</Table>}</Paged>
  </Panel>;
}

function CreateCheckout({ company, acceptanceId }: { company: Membership; acceptanceId: string }) {
  const accepted = useRead<Acceptance>(`/commercial-acceptances/${encodeURIComponent(acceptanceId)}`), command = useCommand(), router = useRouter();
  const [page, setPage] = useState(1), [addressId, setAddressId] = useState("");
  const addresses = useRead<Page<Address>>(`/companies/${company.company_id}/addresses?page=${page}&limit=10`);
  const [selectedAddress, setSelectedAddress] = useState<Address | null>(null), [createdId, setCreatedId] = useState<string | null>(null);
  if (!accepted.data || accepted.error) return <ReadState error={accepted.error} retry={accepted.reload} />;
  if (accepted.data.buyer_id !== company.company_id) return <Notice tone="error">This acceptance belongs to a different buyer workspace.</Notice>;
  const row = accepted.data;
  return <div className="p2-stack">
    <Panel title="Accepted supplier terms" description={`Acceptance reference ${row.id}`}><TermsSummary snapshot={row.snapshot} /><p>Terms expire {time(row.expires_at)}. Stock and product availability are checked again when checkout starts.</p></Panel>
    <Panel title="Choose delivery address" description="The address is frozen for this acceptance once checkout starts.">
      {row.checkout_id ? <Notice>A checkout already exists for this acceptance. <WorkspaceLink href={`${root(company)}/checkouts/${row.checkout_id}`}>Recover existing checkout</WorkspaceLink></Notice> : <>
        {!addresses.data || addresses.error ? <ReadState error={addresses.error} retry={addresses.reload} /> : addresses.data.items.length ? <ActionForm submit="Reserve stock and create checkout" disabled={!!createdId || company.verification_status !== "approved"} successMessage="Checkout created. No payment has been collected." onSave={async () => {
          if (!addressId) throw new Error("Choose a delivery address.");
          try {
            const checkout = await command<Checkout>("/checkouts", { acceptance_id: row.id, address_id: addressId });
            setCreatedId(checkout.id);
            router.push(`${root(company)}/checkouts/${checkout.id}`);
          } catch (error) { accepted.reload(); throw error; }
        }}><Select label="Saved delivery address" required value={addressId} onChange={event => { const selected = addresses.data?.items.find(address => address.id === event.target.value); setAddressId(event.target.value); setSelectedAddress(selected ?? null); }}><option value="">Choose an address</option>{addresses.data.items.map(address => <option key={address.id} value={address.id}>{address.label}: {address.line1}, {address.city} {address.postal_code}</option>)}{selectedAddress && !addresses.data.items.some(address => address.id === selectedAddress.id) && <option value={selectedAddress.id}>{selectedAddress.label}: {selectedAddress.line1}</option>}</Select>
          <Pagination data={addresses.data} onPage={setPage} />
          {selectedAddress && <AddressSummary address={selectedAddress} />}
          <Notice>Only a verified buyer owner or designated purchase approver can reserve stock. The server returns the existing checkout on a retry, not a second stock hold.</Notice>
        </ActionForm> : <Empty title="Add a delivery address first" action={<WorkspaceLink href={`${root(company)}/addresses`}>Manage addresses</WorkspaceLink>}>A business owner can add a saved delivery address.</Empty>}
      </>}
      {createdId && <WorkspaceLink href={`${root(company)}/checkouts/${createdId}`}>Open saved checkout</WorkspaceLink>}
    </Panel>
  </div>;
}
function AddressSummary({ address }: { address: Address }) {
  return <address className="p2-address">{address.label}<br />{address.line1}<br />{address.city}, {address.region} {address.postal_code}<br />{address.country}</address>;
}

function CheckoutDetail({ company, profile, id }: { company: Membership; profile: Profile; id: string }) {
  const resource = useRead<Checkout>(`/checkouts/${encodeURIComponent(id)}`), command = useCommand();
  const [busy, setBusy] = useState(false), [feedback, setFeedback] = useState(""), [error, setError] = useState(""), [cancel, setCancel] = useState(false);
  const [callback, setCallback] = useState<Callback | null>(null), [proforma, setProforma] = useState<Proforma | null>(null);
  const [verifying, setVerifying] = useState(false);
  const running = useRef(false), callbackRef = useRef<Callback | null>(null);
  // Recover asynchronous capture or an expiry without creating or repeating any payment intent.
  useEffect(() => {
    const refresh = () => resource.reload();
    const visible = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", visible);
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", visible); };
  }, []);
  const expiry = resource.data?.expires_at, checkoutState = resource.data?.state;
  useEffect(() => {
    if (!expiry || checkoutState !== "pending") return;
    const remaining = new Date(expiry).getTime() - Date.now();
    // A local clock schedules a fresh read; it never declares payment success or expiry.
    if (remaining <= 0 || remaining > 2147483000) return;
    const timer = window.setTimeout(resource.reload, remaining + 250);
    return () => window.clearTimeout(timer);
  }, [expiry, checkoutState]);
  if (!resource.data || resource.error) return <Panel title={resource.error ? "Checkout status unavailable" : "Checking your checkout"} description="Payment and order status are confirmed from saved server records.">
    <div className="p2-payment-result" role="status"><Icon name="shield" /><p>{resource.error ? "We could not read the saved result. Do not repeat a payment while its outcome is uncertain." : "Loading the latest checkout, funding and order details…"}</p></div>
    <div className="p2-result-actions">{resource.error && <button type="button" className="button button-primary" onClick={resource.reload}>Check saved status again</button>}<WorkspaceLink className="button button-secondary" href={`${root(company)}/checkouts`}>Back to checkouts</WorkspaceLink></div>
  </Panel>;
  const row = resource.data;
  if (![row.buyer_id, row.supplier_id].includes(company.company_id)) return <Notice tone="error">This checkout belongs to another workspace.</Notice>;
  const buyer = row.buyer_id === company.company_id;
  const pending = row.state === "pending" && row.funding === "none";
  const paymentState = row.payment_state ?? row.payment?.state;
  const paymentInProgress = ["authorized", "captured"].includes(paymentState ?? "");
  const canPay = buyer && company.verification_status === "approved" && canOpenGateway(row);
  const canRecordReference = buyer && company.verification_status === "approved" && pending && row.payment == null && row.payment_state == null;
  async function withFundingLock(work: () => Promise<void>) {
    if (running.current) throw new Error("Wait for the current checkout action to finish. Refresh saved state before repeating a funding action.");
    running.current = true; setBusy(true);
    try { await work(); }
    finally { running.current = false; setBusy(false); }
  }
  async function verify(result: Callback) {
    setVerifying(true); setError("");
    setCallback(result); callbackRef.current = result;
    setFeedback("Checking the signed callback and provider payment state on the server.");
    try {
      await command("/payments/verify", { checkout_id: id, order_id: result.razorpay_order_id, payment_id: result.razorpay_payment_id, signature: result.razorpay_signature });
      setCallback(null); callbackRef.current = null;
      setFeedback("Verification request completed. The saved checkout state below determines whether an order is confirmed.");
    } catch { setError("Payment verification could not be confirmed. No new payment has been started."); setFeedback("Payment outcome is not yet confirmed here. Refresh saved state or retry verification of this same callback. Do not start another payment."); }
    finally { setVerifying(false); resource.reload(); }
  }
  async function openPayment() {
    if (running.current) return;
    running.current = true; setBusy(true); setError(""); setFeedback("");
    try {
      // Refresh before acting: no financial action based on a stale tab.
      const fresh = await api<Checkout>(`/checkouts/${id}`);
      resource.setData(fresh);
      if (!canOpenGateway(fresh)) throw new Error("Checkout funding or payment state changed, or an existing attempt is unresolved. Review saved state; do not start another payment.");
      if (callbackRef.current) throw new Error("Verify the existing callback before opening another payment window.");
      const intent = await command<PaymentIntent>(`/checkouts/${id}/payment`);
      if (!isRazorpayTestIntent(intent)) {
        resource.reload();
        throw new Error(intent.mode === "local-test" ? "This environment uses a local test provider, not Razorpay Checkout. No browser action can mark that payment captured. Use the server test harness or ask an administrator." : "A confirmed Razorpay TEST order is not available. Refresh saved checkout state and ask an administrator if initiation is uncertain. Do not create another checkout or payment intent.");
      }
      const Razorpay = await loadTestCheckout();
      await new Promise<void>((resolve, reject) => {
        let callbackStarted = false;
        const payment = new Razorpay({
          key: intent.key_id!, order_id: intent.provider_order_id!, name: "PT Market",
          description: "TEST payment only. No live money.", prefill: { name: profile.display_name },
          handler: result => {
            callbackStarted = true;
            verify(result).then(resolve, reject);
          },
          modal: { ondismiss: () => {
            if (!callbackStarted) { setFeedback("Payment window closed. This is not proof of payment failure or success. Refresh the saved state before continuing."); resource.reload(); resolve(); }
          } },
        });
        payment.on("payment.failed", () => {
          setFeedback("The payment window reported a failure. The provider and saved checkout remain authoritative. Refresh state; do not pay a second time while the outcome is uncertain.");
          resource.reload();
          // Keep the intent locked until the provider window is dismissed or returns a signed callback.
        });
        payment.open();
      });
    } catch { setError("The test payment could not be opened or confirmed. Check saved status before trying again. If an attempt is unresolved, ask an administrator to review it. Do not send another payment."); resource.reload(); }
    finally { setBusy(false); running.current = false; }
  }
  async function requestProforma() {
    if (running.current) return;
    running.current = true; setBusy(true); setError("");
    try { setProforma(await command<Proforma>(`/checkouts/${id}/proforma`)); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); running.current = false; }
  }
  return <div className="p2-stack">
    <Panel title="Checkout and payment status" description={`Checkout reference ${row.id}`} action={<Status value={row.state} />}>
      {verifying ? <div className="p2-payment-result" role="status" aria-live="polite"><span className="app-spinner" aria-hidden="true" /><div><h3>Checking your payment</h3><p>Verifying the signed response and saved provider state. Keep this checkout open and do not pay again.</p></div></div> : <FundingState row={row} />}
      <dl className="detail-list"><div><dt>Stock hold / checkout expiry</dt><dd>{time(row.expires_at)}</dd></div><div><dt>Gateway payment</dt><dd>{paymentState ? <Status value={paymentState} /> : "Not initiated"}</dd></div><div><dt>Funding</dt><dd>{row.funding.replaceAll("_", " ")}</dd></div>{row.payment && <div><dt>Saved payment attempt</dt><dd>{row.payment.id}</dd></div>}{row.transfer_reference && <div><dt>Unconfirmed transfer reference</dt><dd>{row.transfer_reference}</dd></div>}</dl>
      <div className="p2-result-actions">
      {row.state === "confirmed" && row.order_id && <WorkspaceLink className="button button-primary" href={`${root(company)}/orders/${row.order_id}`}>Open confirmed order<Icon name="arrow" /></WorkspaceLink>}
      <button className="button button-secondary" type="button" disabled={busy} onClick={resource.reload}>Refresh saved state</button>
      {callback && <button className="button button-secondary" type="button" disabled={busy} onClick={async () => { if (running.current) return; running.current = true; setBusy(true); setError(""); try { await verify(callback); } finally { running.current = false; setBusy(false); } }}>Retry same payment verification</button>}
      {["expired", "cancelled"].includes(row.state) && <WorkspaceLink className="button button-secondary" href={`${root(company)}/checkouts`}>Back to checkouts</WorkspaceLink>}
      </div>
      {feedback && <Notice>{feedback}</Notice>}{error && <Notice tone="error">{error}</Notice>}
    </Panel>
    <Panel title="Frozen terms and delivery"><TermsSummary snapshot={row.snapshot} /><h3>Delivery address</h3><AddressSummary address={row.address_snapshot} /></Panel>
    {buyer && <Panel title="Proforma document" description="A proforma is a quotation document, not a payment receipt or funding confirmation.">
      <button className="button button-secondary" type="button" disabled={busy || !["pending", "confirmed"].includes(row.state)} onClick={requestProforma}>{proforma ? "Refresh proforma readiness" : "Request proforma PDF"}</button>
      {proforma && <div className="p2-inline"><Status value={proforma.state} /><span>{proforma.filename}</span>{proforma.state === "generated" && <button className="button button-secondary" type="button" disabled={busy} onClick={async () => { if (running.current) return; running.current = true; setBusy(true); setError(""); try { await downloadDocument(proforma.id, proforma.filename); } catch (error) { setError(message(error)); } finally { setBusy(false); running.current = false; } }}>Download proforma PDF</button>}</div>}
      {proforma?.state === "pending" && <Notice>The PDF is queued for generation. Refresh readiness to check for the actual file.</Notice>}
      {proforma?.state === "failed" && <Notice tone="error">PDF generation failed. An administrator must retry document generation.</Notice>}
    </Panel>}
    {buyer && pending && <Panel title="Choose funding method" description="Razorpay TEST MODE only. No live charge, automatic refund or live settlement is performed.">
      {Number(row.snapshot.total) === 0 ? <ActionForm submit="Confirm zero-total order" disabled={busy || company.verification_status !== "approved"} successMessage="Confirmation requested. Refresh saved checkout state to see the result." onSave={async () => {
        await withFundingLock(async () => { await command(`/checkouts/${id}/confirm-no-payment`); resource.reload(); });
      }}><label className="checkbox-field"><input type="checkbox" required />Confirm this zero-total order without collecting payment.</label></ActionForm> : <>
        <button className="button button-primary" type="button" disabled={busy || !canPay || !!callback} onClick={openPayment}>{busy ? "Payment or document action in progress…" : row.payment ? "Open existing Razorpay TEST order" : "Pay with Razorpay TEST MODE"}</button>
        <p className="field-hint">This button contacts the configured test payment provider and loads its trusted checkout script. Dismissal does not confirm an outcome. An unresolved attempt blocks another payment; refresh state or ask an administrator to reconcile it. A server-confirmed failed attempt reuses the same provider order.</p>
        <ActionForm submit="Save unconfirmed bank reference" disabled={busy || !canRecordReference || !!callback} successMessage="Reference saved, not payment confirmed. Administrator verification is still required." onSave={async form => {
          await withFundingLock(async () => {
            const fresh = await api<Checkout>(`/checkouts/${id}`); resource.setData(fresh);
            if (fresh.state !== "pending" || fresh.funding !== "none" || fresh.payment != null || fresh.payment_state != null) throw new Error("The saved checkout state changed or a gateway attempt exists. Resolve it before recording a transfer reference.");
            const result = await command<{ state: string }>(`/checkouts/${id}/bank-transfer`, { reference: text(form, "reference") }); resource.reload();
            if (result.state !== "pending") throw new Error(`Checkout is ${result.state.replaceAll("_", " ")}. The transfer reference is not payment confirmation.`);
          });
        }}><Field label="Demo bank-transfer reference" name="reference" required minLength={3} maxLength={200} defaultValue={row.transfer_reference ?? ""} /><Notice>Saving a reference does not confirm a transfer or create an order. There are no invented bank account details here. Resolve any gateway attempt before switching funding methods.</Notice></ActionForm>
        <Notice title="Need credit?">Credit requires a separate full-value administrator approval with evidence. This checkout cannot self-approve credit. Ask your administrator to review checkout {row.id}; do not send real funds for this demonstration.</Notice>
      </>}
      <button className="button button-secondary" type="button" disabled={busy || paymentInProgress || (!!row.payment && paymentState !== "failed") || !!callback || company.verification_status !== "approved"} onClick={() => setCancel(true)}>Cancel unpaid checkout</button>
      {company.verification_status !== "approved" && <Notice>Your buyer verification must be approved before funding or cancelling this checkout.</Notice>}
    </Panel>}
    {!buyer && <Notice>Supplier view is read-only. Payment and cancellation require a verified buyer owner or designated approver.</Notice>}
    <Confirmation open={cancel} title="Cancel unpaid checkout?" label="Cancel checkout" onCancel={() => setCancel(false)} onConfirm={async () => {
      await withFundingLock(async () => {
        const fresh = await api<Checkout>(`/checkouts/${id}`); resource.setData(fresh);
        const state = fresh.payment_state ?? fresh.payment?.state;
        if ((fresh.payment != null || fresh.payment_state != null) && state !== "failed") throw new Error("An unresolved payment attempt blocks cancellation here. Ask an administrator to reconcile it.");
        await command(`/checkouts/${id}/cancel`); resource.reload();
      });
    }}>This releases the stock hold if the server confirms cancellation is safe. It does not refund or undo a captured payment.</Confirmation>
  </div>;
}

function FundingState({ row }: { row: Checkout }) {
  const state = row.payment_state ?? row.payment?.state;
  const result = row.state === "reconciliation" ? {
    title: "Payment needs a review", tone: "error", copy: "An administrator must reconcile this checkout. Share the checkout reference below. Do not send another payment or start another checkout.",
  } : row.state === "confirmed" ? {
    title: row.order_id ? "Your order is confirmed" : "Funding confirmed. Recovering your order.",
    tone: "success", copy: `The server confirms funding by ${row.funding.replaceAll("_", " ")}. ${row.order_id ? "Open your order to follow fulfilment and documents." : "Refresh saved state to recover the order reference. Do not pay again."}`,
  } : row.state === "expired" ? {
    title: "This checkout has expired", tone: "info", copy: "The server has released this stock hold. Do not pay against it. If payment was attempted, ask an administrator to reconcile the outcome before seeking new terms.",
  } : row.state === "cancelled" ? {
    title: "Checkout cancelled", tone: "info", copy: "This checkout is closed. Cancellation is not a refund confirmation. Ask an administrator to review any attempted payment before starting again.",
  } : state === "authorized" || state === "captured" ? {
    title: "Order confirmation is pending", tone: "info", copy: state === "authorized" ? "Payment is authorised, but capture and order confirmation are still pending. Do not pay again. Refresh saved state after processing." : "The saved attempt shows capture, not a confirmed order. Refresh saved state for the order or reconciliation result. Do not pay again.",
  } : state === "failed" ? {
    title: "Payment attempt failed", tone: "error", copy: "The saved gateway attempt is marked failed. Refresh saved state before reopening the same provider order. No order is confirmed by this result.",
  } : row.payment || state ? {
    title: "Payment outcome not confirmed", tone: "info", copy: "An attempt is saved, but its final result is not confirmed. Refresh saved state or ask an administrator to review it. Do not start another payment.",
  } : {
    title: "Checkout is awaiting funding", tone: "info", copy: "Stock is held until the saved expiry below. An order is created only after confirmed funding, authorised credit or explicit zero-total confirmation.",
  };
  return <div className={`p2-payment-result p2-result-${result.tone}`} role="status"><Icon name={result.tone === "success" ? "check" : "shield"} /><div><h3>{result.title}</h3><p>{result.copy}</p><span className="field-hint">Test mode only. No live charge or automatic refund.</span></div></div>;
}
