"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { Page } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { Empty } from "../../workspace/ui";
import { Pagination, ReadState, useRead } from "../../phase2/orders/shared";

export { ReadState, useRead };
export function Heading({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <header className="p3a-heading"><div><h1>{title}</h1><p>{description}</p></div>{action}</header>;
}
export function Back({ section, children }: { section: string; children: ReactNode }) {
  return <WorkspaceLink href={`/workspaces/admin/${section}`} className="button button-secondary">{children}</WorkspaceLink>;
}
export function usePaged<T>(path: string) {
  const [page, setPage] = useState(1);
  const read = useRead<Page<T>>(`${path}${path.includes("?") ? "&" : "?"}page=${page}&limit=20`);
  const pages = Math.max(1, Math.ceil((read.data?.total ?? 0) / (read.data?.limit ?? 20)));
  useEffect(() => { if (read.data && page > pages) setPage(pages); }, [read.data, page, pages]);
  return { ...read, page, setPage, pages };
}
export function PagedResults<T>({ read, children, empty }: {
  read: ReturnType<typeof usePaged<T>>; children: (items: T[]) => ReactNode; empty: string;
}) {
  return <ReadState loading={read.loading} error={read.error} retry={read.reload}>
    {!read.loading && !read.error && read.data && (read.data.items.length ? <>{children(read.data.items)}<Pagination page={read.page} totalPages={read.pages} onChange={read.setPage} /></> : <Empty title={empty}>There are no records to show.</Empty>)}
  </ReadState>;
}
export function timestamp(value: string | null) {
  if (!value) return "No end";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
