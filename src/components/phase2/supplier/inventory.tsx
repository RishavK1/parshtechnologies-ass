"use client";

import { useEffect, useRef, useState } from "react";
import { api, RequestError } from "../../workspace/api";
import type { Page } from "../../workspace/api";
import { ActionForm, Empty, Field, Notice, Panel, Table } from "../../workspace/ui";
import { Pagination } from "../../workspace/business-settings";
import { ReadState, Select, useSupplierRead } from "./common";
import type { Balance, CategoryDetail, Product } from "./model";
import { availableStock, selectionLabel } from "./model";
import { addNavigationBlock } from "../../workspace/guard";

type Adjustment = { configuration: Record<string, string>; delta: string; reason: string; request_key: string };

export function ProductInventory({ product }: { product: Product }) {
  const [page, setPage] = useState(1), [uncertain, setUncertain] = useState(false), [formVersion, setFormVersion] = useState(0);
  const [result, setResult] = useState("");
  const intent = useRef<Adjustment | null>(null);
  const read = useSupplierRead<Page<Balance>>(`/supplier/products/${product.id}/inventory?page=${page}&limit=20`);
  const category = useSupplierRead<CategoryDetail>(`/categories/${product.category_id}`);
  useEffect(() => {
    const navigate = (event: Event) => {
      if (intent.current) { addNavigationBlock(event, { message: "The last stock adjustment is still pending or uncertain. Retry the same saved request to recover its result before leaving this view.", hard: true }); setResult(""); }
    };
    window.addEventListener("pt:before-navigate", navigate);
    return () => window.removeEventListener("pt:before-navigate", navigate);
  }, []);
  if (read.error) return <ReadState error={read.error} retry={read.reload} />;
  return <Panel title={`Stock for ${product.name}`} description={`Quantities are in ${product.unit}. Available stock is on hand minus reserved. Balances are changed by audited adjustments, not overwritten.`}>
    {result && <Notice tone="success">{result}</Notice>}
    {!read.data ? <ReadState error={read.error} retry={read.reload} /> : read.data.items.length ? <><Table caption="Configuration stock balances" headers={["Configuration", "On hand", "Reserved", "Available"]}>{read.data.items.map(balance => <tr key={balance.configuration_key}><td>{selectionLabel(balance.configuration, category.data?.schema.definitions)}</td><td>{balance.quantity}</td><td>{balance.reserved}</td><td>{availableStock(balance.quantity, balance.reserved)}</td></tr>)}</Table><Pagination data={read.data} onPage={setPage} /></> : <Empty title="No stock balances yet">Add a stock adjustment once tracking is enabled.</Empty>}
    {product.inventory_mode === "none" ? <Notice>Inventory tracking is off. Choose product-level or configuration-level tracking in the product editor before adjusting stock.</Notice> : <div className="p2-supplier-form">
      <h3>Adjust stock</h3>
      {uncertain && <Notice title="The last result is not confirmed">Your exact adjustment and request key are preserved. Retry it to retrieve the result without creating a duplicate. Do not create another adjustment for the same stock change.<p className="reference-id">Request key: {intent.current?.request_key}</p></Notice>}
      <ActionForm key={formVersion} submit={uncertain ? "Retry same adjustment" : "Record stock adjustment"} successMessage="Stock adjustment recorded." onSave={async form => {
        if (!intent.current) {
          setResult("");
          const configuration = product.inventory_mode === "configuration" ? Object.fromEntries(Object.keys(product.allowed_options).map(key => [key, String(form.get(`configuration.${key}`) ?? "")]).filter(([, value]) => value)) : {};
          if (product.excluded_combinations.some(combination => Object.entries(combination).every(([key, value]) => configuration[key] === value))) throw new Error("This configuration is excluded from the product.");
          intent.current = { configuration, delta: String(form.get("delta")), reason: String(form.get("reason")).trim(), request_key: crypto.randomUUID() };
        }
        try {
          const response = await api<{ replayed: boolean }>(`/supplier/products/${product.id}/inventory-adjustments`, { method: "POST", body: intent.current, idempotencyKey: intent.current.request_key });
          setResult(response.replayed ? "The original stock adjustment is confirmed. No duplicate movement was created." : "Stock adjustment recorded.");
          intent.current = null; setUncertain(false); read.reload(); setFormVersion(value => value + 1);
        } catch (err) {
          if (err instanceof RequestError && err.status >= 400 && err.status < 500) { intent.current = null; setUncertain(false); }
          else setUncertain(true);
          throw err;
        }
      }}><fieldset disabled={uncertain}>
        {product.inventory_mode === "configuration" && Object.entries(product.allowed_options).map(([key, values]) => <Select key={key} label={category.data?.schema.definitions[key]?.label ?? key.replaceAll("_", " ")} name={`configuration.${key}`} hint="Choose the exact configuration being adjusted."><option value="">Not selected</option>{values.map(value => <option key={value}>{value}</option>)}</Select>)}
        <Field label={`Quantity change (${product.unit})`} name="delta" required inputMode="decimal" pattern="-?(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?" hint="Positive adds stock; negative removes stock. Up to four decimal places. Cannot be zero or reduce stock below reserved quantity." />
        <Field label="Reason for adjustment" name="reason" required minLength={3} maxLength={500} />
      </fieldset><p className="field-hint">A unique request key is retained for retries of this adjustment.</p></ActionForm>
    </div>}
  </Panel>;
}
