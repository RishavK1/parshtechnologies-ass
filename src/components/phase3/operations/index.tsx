"use client";

import type { Membership, Profile } from "../../workspace/api";
import { Notice } from "../../workspace/ui";
import { OrderScreens } from "../../phase2/orders";
import { DocumentsScreen } from "./documents";
import { DisputesQueue, OperationsQueue, ReconciliationQueue, SettlementsQueue } from "./queues";
import "./operations.css";

export function OperationsScreens({ company, profile, section, segments }: {
  company?: Membership; profile: Profile; section: string; segments: string[];
}) {
  const admin = !company && profile.is_admin && profile.status === "active";
  const supplier = company?.kind === "supplier" && company.company_status === "active" && profile.status === "active";
  if (section === "settlements" && supplier) return <div className="ops-view"><SettlementsQueue key={company.company_id} company={company} /></div>;
  if (!admin) return <Notice tone="error">These operational controls require an active administrator account. Supplier settlement records are available in the supplier workspace.</Notice>;
  if (section === "disputes" && segments[0]) return <OrderScreens company={undefined} profile={profile} section="disputes" segments={segments} />;
  return <div className="ops-view">
    {section === "disputes" ? <DisputesQueue /> : section === "reconciliation" ? <ReconciliationQueue selectedId={segments[0]} /> :
      section === "settlements" ? <SettlementsQueue /> : section === "operations" ? <OperationsQueue initialTab={segments[0]} /> :
        section === "documents" ? <DocumentsScreen initialOrderId={segments[0]} /> : <Notice tone="error">This operations section is unavailable.</Notice>}
  </div>;
}
