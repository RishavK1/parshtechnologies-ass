"use client";

import type { Membership, Profile } from "../../workspace/api";
import { Notice } from "../../workspace/ui";
import { ImportHistory } from "./history";
import { ImportUpload } from "./upload";
import { ImportDetail } from "./detail";
import "./imports.css";

export type ImportScreensProps = { company: Membership | undefined; profile: Profile; segments: string[] };

export function ImportScreens({ company, profile, segments }: ImportScreensProps) {
  if (!company) return <Notice tone="error">Choose a buyer or supplier workspace to view imports.</Notice>;
  if (segments.length > 1 || segments[0] && segments[0] !== "new" && !/^[0-9a-f-]{36}$/i.test(segments[0]))
    return <Notice tone="error">This import page is not available.</Notice>;
  const base = `/workspaces/${encodeURIComponent(company.company_id)}/imports`;
  return <div className="p3-imports" key={`${base}/${segments.join("/")}`}>
    {!segments.length ? <ImportHistory company={company} base={base} /> : segments[0] === "new"
      ? <ImportUpload company={company} base={base} />
      : <ImportDetail company={company} profile={profile} id={segments[0]} base={base} />}
  </div>;
}
