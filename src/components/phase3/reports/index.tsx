"use client";

import { useEffect, useRef, useState } from "react";
import { api, message } from "../../workspace/api";
import type { Membership, Profile } from "../../workspace/api";
import { Empty, Field, Loading, Notice, Panel, Table } from "../../workspace/ui";
import { WorkspaceLink } from "../../workspace/navigation";
import { downloadReport, emptyFilters, reportMoney, reportQuery, reportRole } from "./contracts";
import type { CategoryRow, Overview, ReportFilters } from "./contracts";
import "./reports.css";

export function ReportScreens({ company, profile }: { company?: Membership; profile: Profile }) {
  const role = reportRole(profile, company);
  const [draft, setDraft] = useState<ReportFilters>(emptyFilters);
  const [applied, setApplied] = useState<ReportFilters>(emptyFilters);
  const [snapshot, setResult] = useState<{ overview: Overview; categories: CategoryRow[]; loadedAt: string; scope: string } | null>(null);
  const [error, setError] = useState(""), [filterError, setFilterError] = useState("");
  const [busy, setBusy] = useState(true), [revision, setRevision] = useState(0);
  const [exporting, setExporting] = useState(""), [exportError, setExportError] = useState("");
  const exportLock = useRef(false);
  const companyId = role === "supplier" ? company?.company_id : undefined;
  const query = reportQuery(applied, companyId);
  const scopeKey = `${role}:${query}`;
  const result = snapshot?.scope === scopeKey ? snapshot : null;
  const base = `/workspaces/${company?.company_id ?? "admin"}`;
  useEffect(() => {
    if (!role) return;
    const controller = new AbortController();
    setBusy(true); setError(""); setResult(null); setExportError("");
    Promise.all([
      api<Overview>(`/${role}/reports/overview?${query}`, { signal: controller.signal }),
      role === "admin" ? api<CategoryRow[]>(`/admin/reports/categories?${query}`, { signal: controller.signal }) : Promise.resolve([]),
    ]).then(([overview, categories]) => {
      if (!controller.signal.aborted) setResult({ overview, categories, loadedAt: new Date().toISOString(), scope: scopeKey });
    }).catch(err => { if (!controller.signal.aborted) setError(message(err)); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [role, query, scopeKey, revision]);
  if (!role) return <Notice title="Commercial reports are restricted.">Reports are available to active supplier owners and platform administrators in their own workspace.</Notice>;
  const changed = draft.from !== applied.from || draft.to !== applied.to || draft.supplier !== applied.supplier;
  async function exportCsv(kind: "orders" | "settlements") {
    if (exportLock.current || busy || !result || changed) return;
    exportLock.current = true; setExporting(kind); setExportError("");
    try { await downloadReport(`/${role}/exports/${kind}?${query}`, `${kind}.csv`); }
    catch (err) { setExportError(message(err)); }
    finally { exportLock.current = false; setExporting(""); }
  }
  return <div className="p3-reports p2-stack">
    <div className="p2-dashboard-intro"><div><h2>Commercial reports</h2><p>{role === "supplier" ? "Your supplier business only." : "Platform totals, or one supplier business."} Dates use order creation time in UTC.</p></div><WorkspaceLink className="button button-secondary" href={`${base}/settlements`}>View settlements</WorkspaceLink></div>
    <form className="p3-report-filters" onSubmit={event => {
      event.preventDefault();
      try { reportQuery(draft, companyId); setFilterError(""); setApplied({ ...draft }); setRevision(value => value + 1); }
      catch (err) { setFilterError(message(err)); }
    }}>
      <Field label="From (UTC)" type="date" value={draft.from} onChange={event => setDraft(current => ({ ...current, from: event.target.value }))} />
      <Field label="Through (UTC)" type="date" value={draft.to} onChange={event => setDraft(current => ({ ...current, to: event.target.value }))} />
      {role === "admin" && <Field label="Supplier business ID" placeholder="All suppliers" value={draft.supplier} onChange={event => setDraft(current => ({ ...current, supplier: event.target.value }))} />}
      <div className="p2-actions"><button type="submit" className="button button-primary" disabled={busy || !!exporting}>Apply filters</button><button type="button" className="button button-secondary" disabled={busy || !!exporting} onClick={() => { setDraft(emptyFilters); setApplied(emptyFilters); setFilterError(""); setRevision(value => value + 1); }}>Reset</button></div>
    </form>
    {filterError && <Notice tone="error">{filterError}</Notice>}
    {changed && <Notice>Filters have changed. Apply them before exporting.</Notice>}
    {error && <Notice tone="error">{error} <button type="button" className="text-button" onClick={() => setRevision(value => value + 1)}>Try again</button></Notice>}
    {busy ? <Loading /> : result && <>
      <p className="p2-muted">Applied scope: {applied.from || "No start date"} through {applied.to || "no end date"}. {role === "supplier" ? company?.name : applied.supplier || "All suppliers"}. Loaded {new Date(result.loadedAt).toLocaleString("en-IN")}.</p>
      <div className="metric-strip p2-metrics-three"><div><span>Confirmed orders</span><strong>{result.overview.confirmed_orders}</strong></div><div><span>Merchandise value</span><strong>{reportMoney(result.overview.gmv, result.overview.currency)}</strong></div><div><span>Commission recorded</span><strong>{reportMoney(result.overview.commission, result.overview.currency)}</strong></div></div>
      <div className="p3-report-definitions"><p>Confirmed orders: {result.overview.definitions.confirmed_orders ?? "Non-cancelled confirmed orders"}.</p><p>Merchandise value: {result.overview.definitions.gmv}.</p><p>Commission: {result.overview.definitions.commission}.</p></div>
      {result.overview.confirmed_orders === 0 && <Notice>No non-cancelled confirmed orders match this scope. Change the dates or reset the filters to see other recorded orders.</Notice>}
      <Panel title="Fulfilment by unit" description={result.overview.definitions.fill_rate}>
        {result.overview.fill_rate_by_unit.length ? <Table caption="Fill rate by unit" headers={["Unit", "Confirmed quantity", "Fulfilled quantity", "Fill rate"]}>{result.overview.fill_rate_by_unit.map(row => <tr key={row.unit ?? "unspecified"}><td>{row.unit || "Unspecified unit"}</td><td>{row.confirmed_quantity}</td><td>{row.fulfilled_quantity}</td><td>{row.fill_rate_percent === null ? "Not available" : `${row.fill_rate_percent}%`}</td></tr>)}</Table> : <Empty title="No fulfilment quantities in this scope.">Cancelled orders are excluded. Different units are never combined.</Empty>}
      </Panel>
      {role === "admin" && <Panel title="Category throughput" description="Non-cancelled orders grouped by category and unit. An order can appear in more than one group; row counts must not be added together.">
        {result.categories.length ? <Table caption="Category throughput" headers={["Category", "Unit", "Orders", "Quantity", "Merchandise value"]}>{result.categories.map(row => <tr key={`${row.category_id}-${row.unit}`}><td>{row.name}</td><td>{row.unit || "Unspecified unit"}</td><td>{row.orders}</td><td>{row.quantity}</td><td>{reportMoney(row.merchandise_value, result.overview.currency)}</td></tr>)}</Table> : <Empty title="No category activity in this scope.">Change the filters to review other recorded orders.</Empty>}
      </Panel>}
      <Panel title="Accounting exports" description="CSV files contain at most 1,000 records. Narrow the filters if an export exceeds that limit. Settlement dates use the related order’s creation time, not the settlement date.">
        <div className="p2-panel-body p2-stack">{exportError && <Notice tone="error">{exportError}</Notice>}<div className="p2-actions">{role === "admin" && <button type="button" className="button button-secondary" disabled={!!exporting || changed} onClick={() => exportCsv("orders")}>{exporting === "orders" ? "Downloading orders…" : "Export orders CSV"}</button>}<button type="button" className="button button-secondary" disabled={!!exporting || changed} onClick={() => exportCsv("settlements")}>{exporting === "settlements" ? "Downloading settlements…" : "Export settlements CSV"}</button></div><p className="p2-muted">Settlement records are not proof of a bank transfer. No live payout is performed.</p></div>
      </Panel>
    </>}
  </div>;
}
