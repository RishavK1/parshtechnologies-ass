"use client";

import type { Profile } from "../../workspace/api";
import { Empty, Notice } from "../../workspace/ui";
import { Categories } from "./categories";
import { Commissions } from "./commissions";
import { Audit, Businesses, Users } from "./oversight";
import "./admin.css";

export function AdminManagement({ profile, section, segments = [] }: { profile: Profile; section: string; segments: string[] }) {
  if (!profile.is_admin || profile.status !== "active") return <Notice tone="error" title="Administrator access required">An active administrator account is required to open this view.</Notice>;
  const content = section === "categories" ? <Categories segments={segments} />
    : section === "businesses" ? <Businesses segments={segments} />
    : section === "commissions" ? <Commissions segments={segments} />
    : section === "users" && !segments.length ? <Users profile={profile} />
    : section === "audit" && !segments.length ? <Audit />
    : <Empty title="Administration view not found" />;
  return <div className="p3a">{content}</div>;
}
