"use client";

import { useEffect, useState } from "react";
import { date } from "../../workspace/api";
import type { Membership, Page } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { Empty, Notice, Panel, Status, Table } from "../../workspace/ui";
import { canUpload, historyPath, importNames, pageCount, summaryText } from "./model";
import type { ImportJob } from "./model";
import { ImportPagination, ReadStatus, useImportRead } from "./shared";

export function ImportHistory({ company, base }: { company: Membership; base: string }) {
  const [page, setPage] = useState(1);
  const read = useImportRead<Page<ImportJob>>(historyPath(company.company_id, page));
  useEffect(() => { if (read.data && page > pageCount(read.data)) setPage(pageCount(read.data)); }, [read.data, page]);
  // The server/browser adapter must scope before pagination, never filter tenants here.
  const wrongScope = read.data?.items.some(job => job.company_id !== company.company_id);
  return <Panel title="Import history" description="Review uploaded files, validation results and recorded changes for this business." action={canUpload(company) && <WorkspaceLink className="button button-primary" href={`${base}/new`}>Upload CSV</WorkspaceLink>}>
    {!canUpload(company) && <Notice>Import history is read-only. Supplier uploads require an active business and owner access.</Notice>}
    <ReadStatus read={read} />
    {wrongScope ? <Notice tone="error">Import history could not be scoped to this business. No records are displayed. Contact the platform administrator.</Notice> : read.data && !read.loading && <div className="p3-import-stack">
      {read.data.items.length ? <Table caption="Business import history" headers={["Import", "Type", "Status", "Rows", "Created", "Action"]}>
        {read.data.items.map(job => <tr key={job.id}><td className="p3-import-id">{job.id}</td><td>{importNames[job.type]}</td><td><Status value={job.state} /></td><td>{summaryText(job.summary)}</td><td>{date(job.created_at)}</td><td><WorkspaceLink href={`${base}/${job.id}`} aria-label={`View ${importNames[job.type].toLowerCase()} import ${job.id}`}>View import</WorkspaceLink></td></tr>)}
      </Table> : <Empty title="No CSV imports yet">Upload a CSV, validate its rows and review the preview before applying any changes.</Empty>}
      <ImportPagination result={read.data} onChange={setPage} />
    </div>}
  </Panel>;
}
