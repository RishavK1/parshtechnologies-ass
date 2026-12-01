"use client";

import { useState } from "react";
import { ActionForm, Confirmation, Empty, Field, Notice, Panel } from "../../workspace/ui";
import { WorkspaceLink } from "../../workspace/navigation";
import { Configuration, Feedback, PriceSummary, ReadState, root, scoped, useCommand, useRead } from "./shared";
import type { Detail, Line, Price } from "./shared";
import { sumPrices } from "./contracts";

type Item = Line & { id: string };
type CartData = { id: string; items: Item[] };
type Validation = { valid: boolean; items: { item_id: string; valid: boolean; price?: Price; available_quantity?: string | null; error?: { message: string } }[] };
export function Cart({ company }: { company: string }) {
  const read = useRead<CartData>(scoped("/cart", company)), command = useCommand();
  const [validation, setValidation] = useState<Validation | null>(null);
  const refresh = () => { setValidation(null); read.reload(); };
  const groups = new Map<string, Item[]>();
  for (const item of read.data?.items ?? []) {
    const key = validation?.items.find(result => result.item_id === item.id)?.price?.supplier_id ?? "unpriced";
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return <div className="p2-stack"><Notice>Cart quantities are not stock reservations. Review current prices, then create one quotation per supplier. Delivery and acceptance happen in quotations.</Notice><ReadState read={read}>{read.data?.items.length ? <>
    <button className="button button-primary" disabled={command.busy} onClick={() => {
      setValidation(null);
      void command.run<Validation>("/cart/validate", "POST", { buyer_id: company }, setValidation, "Cart repriced. Review every line before continuing.");
    }}>{command.busy ? "Reviewing…" : "Review current prices and availability"}</button><Feedback command={command} />
    {[...groups.entries()].map(([supplierId, items], index) => <section className="p2-stack" key={supplierId}><h2>{supplierId === "unpriced" ? "Cart items" : `Supplier group ${index + 1}`}</h2>{supplierId !== "unpriced" && <WorkspaceLink href={`${root(company)}/suppliers/${supplierId}`}>View supplier</WorkspaceLink>}{items.map(item => <CartItem key={item.id} company={company} item={item} result={validation?.items.find(result => result.item_id === item.id)} reload={refresh} />)}{supplierId !== "unpriced" && <Panel title="Supplier merchandise total" description="Indicative merchandise and tax only. Delivery is not included."><PriceSummary price={{ ...sumPrices(items.flatMap(item => {
      const price = validation?.items.find(result => result.item_id === item.id)?.price;
      return price ? [price] : [];
    })) }} /></Panel>}</section>)}
    {validation && (validation.valid ? <WorkspaceLink className="button button-primary" href={`${root(company)}/quotations`}>Continue to supplier quotations</WorkspaceLink> : <Notice tone="error">Some lines need attention. Update or remove them, then review prices again.</Notice>)}
  </> : <Empty title="Your cart is empty" action={<WorkspaceLink href={`${root(company)}/catalogue`}>Browse products</WorkspaceLink>}>Configure a product or use quick order to add quantities.</Empty>}</ReadState></div>;
}
function CartItem({ company, item, result, reload }: { company: string; item: Item; result?: Validation["items"][number]; reload: () => void }) {
  const product = useRead<Detail>(`/products/${item.product_id}?buyer_company_id=${encodeURIComponent(company)}`), command = useCommand();
  const [quantity, setQuantity] = useState(item.quantity), [configuration, setConfiguration] = useState(item.configuration), [remove, setRemove] = useState(false);
  return <Panel title={result?.price?.name ?? product.data?.name ?? "Cart product"}>
    <ReadState read={product}>{product.data && <><WorkspaceLink href={`${root(company)}/catalogue/${item.product_id}`}>Product details</WorkspaceLink><ActionForm submit="Update cart line" onSave={async () => {
      const value = await command.run(`/cart/items/${item.id}`, "PATCH", { quantity, configuration }, reload);
      if (!value) throw new Error("Cart line could not be updated.");
    }}><Configuration product={product.data} value={configuration} onChange={setConfiguration} /><Field label={`Quantity (${product.data.unit})`} type="number" min={product.data.rules.moq} step="any" hint={`Minimum ${product.data.rules.moq}. Use a multiple of ${product.data.rules.pack_size}.`} value={quantity} onChange={event => setQuantity(event.target.value)} required /></ActionForm></>}</ReadState>
    {!product.data && !product.loading && <p>This product may no longer be available. Remove the line or retry loading its details.</p>}
    {result?.price && <PriceSummary price={result.price} />}{result && !result.valid && <Notice tone="error">{result.error?.message ?? `Requested quantity unavailable${result.available_quantity !== null && result.available_quantity !== undefined ? `. Available: ${result.available_quantity}` : ""}.`}</Notice>}
    <Feedback command={command} /><button className="button button-secondary" disabled={command.busy} onClick={() => setRemove(true)}>Remove line</button><Confirmation open={remove} title="Remove this cart line?" label="Remove line" onCancel={() => setRemove(false)} onConfirm={async () => {
      const value = await command.run(`/cart/items/${item.id}`, "DELETE", undefined, reload);
      if (!value) throw new Error("Cart line could not be removed.");
    }}>This configured quantity will be removed from your cart.</Confirmation>
  </Panel>;
}
