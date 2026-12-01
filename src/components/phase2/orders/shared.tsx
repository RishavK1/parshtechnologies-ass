"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Approver, Membership, Page } from "../../workspace/api";
import { api, message } from "../../workspace/api";
import { Loading, Notice, Table } from "../../workspace/ui";
import { configuration, money, validatedText } from "./model";
import type { Snapshot, DeliveryAddress } from "./model";

export function useRead<T>(path: string | null) {
  const [data, setData] = useState<T>();
  const [dataPath, setDataPath] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!!path);
  const [revision, setRevision] = useState(0);
  const [completedRevision, setCompletedRevision] = useState(-1);
  const generation = useRef(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    const version = ++generation.current;
    if (!path) { setLoading(false); setData(undefined); setError(""); return; }
    const controller = new AbortController();
    setLoading(true); setError("");
    api<T>(path, { signal: controller.signal }).then(result => {
      if (version === generation.current) { setData(result); setDataPath(path); }
    }).catch(error => {
      if (!controller.signal.aborted && version === generation.current) setError(message(error));
    }).finally(() => {
      if (!controller.signal.aborted && version === generation.current) { setLoading(false); setCompletedRevision(revision); }
    });
    return () => controller.abort();
  }, [path, revision]);
  return { data: dataPath === path ? data : undefined, error, loading: !!path && (loading || completedRevision !== revision || dataPath !== path && !error), reload };
}
export function ReadState({ loading, error, retry, children }: {
  loading: boolean; error: string; retry: () => void; children?: ReactNode;
}) {
  return <>{error && <Notice tone="error">{error} <button type="button" className="button button-secondary" onClick={retry}>Try again</button></Notice>}{loading && <Loading />}{children}</>;
}
export function useApproverAccess(company: Membership | undefined) {
  const [allowed, setAllowed] = useState(false), [error, setError] = useState("");
  const [loading, setLoading] = useState(false), [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  const companyId = company?.kind === "buyer" && company.role !== "owner" ? company.company_id : undefined;
  const memberId = company?.id;
  useEffect(() => {
    setAllowed(false); setError("");
    if (!companyId || !memberId) { setLoading(false); return; }
    const controller = new AbortController();
    setLoading(true);
    void (async () => {
      try {
        for (let page = 1; ; page++) {
          const result = await api<Page<Approver>>(`/companies/${companyId}/approvers?page=${page}&limit=100`, { signal: controller.signal });
          if (controller.signal.aborted) return;
          if (result.items.some(item => item.member_id === memberId)) { setAllowed(true); break; }
          if (page * result.limit >= result.total || !result.items.length) break;
        }
      } catch (error) { if (!controller.signal.aborted) setError(message(error)); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [companyId, memberId, revision]);
  return { allowed, error, loading, reload };
}
// Keep a key for each exact intent, including after an uncertain network response.
export function useCommand() {
  const keys = useRef(new Map<string, string>());
  return async <T,>(path: string, body: unknown = {}, method = "POST"): Promise<T> => {
    const intent = method + path + JSON.stringify(body);
    let key = keys.current.get(intent);
    if (!key) { key = crypto.randomUUID(); keys.current.set(intent, key); }
    const options = { method, body, idempotencyKey: key };
    const result = await api<T>(path, options);
    // A later deliberate submission is a new intent; uncertain failures retain the key.
    keys.current.delete(intent);
    return result;
  };
}
export function TextArea({ label, name, minLength = 1, maxLength, hint }: {
  label: string; name: string; minLength?: number; maxLength: number; hint?: string;
}) {
  const id = useId();
  return <div className="app-field"><label htmlFor={id}>{label}</label><textarea id={id} name={name} rows={4} required minLength={minLength} maxLength={maxLength} aria-describedby={hint ? id + "-hint" : undefined} />{hint && <span className="field-hint" id={id + "-hint"}>{hint}</span>}</div>;
}
export function Select({ label, value, onChange, children }: {
  label: string; value: string; onChange: (value: string) => void; children: ReactNode;
}) {
  const id = useId();
  return <div className="app-field"><label htmlFor={id}>{label}</label><select id={id} value={value} onChange={event => onChange(event.target.value)}>{children}</select></div>;
}
export function Pagination({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (page: number) => void }) {
  return <nav className="p2-actions" aria-label="Pagination"><button type="button" className="button button-secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button><span>Page {page} of {Math.max(1, totalPages)}</span><button type="button" className="button button-secondary" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>Next</button></nav>;
}
export function FrozenTerms({ snapshot, address }: { snapshot: Snapshot; address: DeliveryAddress }) {
  return <div className="p2-stack"><p className="p2-muted">These are the accepted order terms, not current catalogue prices.</p>
    <dl className="p2-summary"><div><dt>Buyer</dt><dd>{snapshot.buyer_business?.name ?? "Not recorded"}<br />Tax ID: {snapshot.buyer_business?.tax_id ?? "Not recorded"}</dd></div><div><dt>Supplier</dt><dd>{snapshot.supplier_business?.name ?? "Not recorded"}<br />Tax ID: {snapshot.supplier_business?.tax_id ?? "Not recorded"}</dd></div><div><dt>Delivery address</dt><dd>{[address.label, address.line1, address.city, address.region, address.postal_code, address.country].filter(Boolean).join(", ")}</dd></div></dl>
    <Table caption="Accepted order items" headers={["Item", "Configuration", "Quantity", "Unit price", "Tax", "Line total"]}>{snapshot.items.map((line, index) => <tr key={index}><td><strong>{line.name}</strong><br />{line.sku}</td><td>{configuration(line.configuration)}</td><td>{line.quantity} {line.unit}</td><td>{money(line.unit_price)}<br />{line.tax_inclusive ? "Tax inclusive" : "Tax exclusive"}</td><td>{line.tax_bps / 100}%<br />{money(line.tax)}</td><td>{money(line.total)}</td></tr>)}</Table>
    <dl className="p2-summary"><div><dt>Merchandise subtotal</dt><dd>{money(snapshot.subtotal)}</dd></div><div><dt>Delivery fee</dt><dd>{money(snapshot.delivery_fee)}</dd></div><div><dt>Delivery tax</dt><dd>{money(snapshot.delivery_tax)}</dd></div><div><dt>Total tax, including delivery</dt><dd>{money(snapshot.tax)}</dd></div><div><dt>Accepted total</dt><dd><strong>{money(snapshot.total)}</strong></dd></div>{snapshot.commission !== undefined && <div><dt>Commission</dt><dd>{money(snapshot.commission)}</dd></div>}{snapshot.supplier_payable !== undefined && <div><dt>Supplier payable</dt><dd>{money(snapshot.supplier_payable)}</dd></div>}</dl>
  </div>;
}
export const text = (data: FormData, name: string, min = 1, max = 5000) =>
  validatedText(String(data.get(name) ?? ""), name.replaceAll("_", " "), min, max);
